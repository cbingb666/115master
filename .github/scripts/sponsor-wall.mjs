import { Buffer } from 'node:buffer'
import { nightSky } from './sponsor-sky.mjs'

const escapeText = text => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')

/** 从爱发电的图片服务取固定尺寸的静态头像，SVG 不引用外部地址。 */
async function avatarData(url, fetchImpl) {
  const response = await fetchImpl(url, { redirect: 'error', signal: AbortSignal.timeout(15000) })
  if (!response.ok)
    throw new Error(`Afdian avatar HTTP ${response.status}`)

  const data = Buffer.from(await response.arrayBuffer())
  if (data.length > 256 * 1024 || !data.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')))
    throw new Error('Afdian returned an invalid avatar')

  return `data:image/png;base64,${data.toString('base64')}`
}

function thumbnail(avatar) {
  if (!URL.canParse(avatar))
    return null

  const url = new URL(avatar)
  if (!/^https:\/\/pic\d+\.afdiancdn\.com$/.test(url.origin) || url.pathname.startsWith('/default/avatar/'))
    return null

  return `${url.origin}${url.pathname}?imageView2/1/w/64/h/64/format/png`
}

/** 每组星座最多六个公开昵称。两端共用位置，窄屏按组纵向展开。 */
const constellations = [
  [[46, 42], [109, 7], [179, 38], [241, 89], [338, 60], [287, 2]],
  [[45, 67], [105, 28], [175, 55], [247, 0], [342, 24], [280, 81]],
  [[48, 30], [118, 71], [161, 4], [226, 32], [289, 81], [345, 12]],
  [[50, 52], [117, 12], [185, 80], [223, 18], [307, 0], [345, 65]],
]

const groupSize = constellations[0].length
export const sponsorLimit = constellations.length * groupSize

function layout(count, mobile) {
  const width = mobile ? 394 : 840
  const columns = mobile ? 1 : 2
  const groups = Math.ceil(count / groupSize)
  const step = mobile ? 139 : 149
  const height = Math.ceil(groups / columns) * step + (mobile ? 186 : 209)
  const stars = []
  const lines = []
  for (let i = 0; i < groups; i++) {
    const size = Math.ceil((count - stars.length) / (groups - i))
    const row = Math.floor(i / columns)
    const right = i % columns === 1
    const centered = mobile || (!right && i === groups - 1)
    const centerX = centered ? width / 2 : right ? width * 0.75 : width * 0.25
    const y = row * step + (mobile ? 73 : right ? 103 : 83)
    const positions = constellations[i].slice(0, size)
    const xs = positions.map(([x]) => x)
    const offset = Math.round(centerX - (Math.max(...xs) + Math.min(...xs)) / 2)
    const points = positions.map(([px, py]) => {
      const x = px + offset
      stars.push({ x, y: y + py })
      return `${x},${y + py}`
    })
    if (size === groupSize && i < 2)
      points.push(points[2])
    if (size > 1)
      lines.push(`<polyline points="${points.join(' ')}"/>`)
  }
  return { width, height, stars, lines }
}

const starTones = ['gold', 'blue', 'blue', 'gold', 'blue', 'violet', 'blue', 'blue', 'gold', 'violet', 'blue', 'blue']
const starSizes = [0.8, 1, 0.75, 1, 0.75, 0.88, 0.8]

const graphemes = new Intl.Segmenter('zh', { granularity: 'grapheme' })

/** 长昵称按完整字符截断。连线遮罩和显示文字共用同一宽度估算。 */
function label(name) {
  const short = name.replace(/^爱发电用户_(?=.)/, '#')
  const chars = Array.from(graphemes.segment(short), part => part.segment)
  const width = chars.reduce((sum, char) => sum + (/^[\w#.-]$/.test(char) && !/[MW]/.test(char) ? 9 : 14), 0)
  const text = width > 92 ? `${chars.slice(0, 3).join('')}…${chars.slice(-2).join('')}` : short
  const fit = width > 76 ? ' textLength="76" lengthAdjust="spacingAndGlyphs"' : ''
  return {
    half: Math.min(38, Math.ceil(width / 2)) + 3,
    svg: `<text y="26"${fit}>${escapeText(text)}</text>`,
  }
}

function marker(avatar, index) {
  if (avatar !== null)
    return `<circle r="14" fill="#dceeff"/><use href="#a${avatar}" clip-path="url(#round)"/>`

  const tone = starTones[index % starTones.length]
  const size = starSizes[index % starSizes.length]
  const delay = (index * 13 % 37) / 10
  return `<g transform="scale(${size})"><g class="glow" style="--period:${index % 2 ? 6 : 4}s;--delay:-${delay}s"><circle r="28" fill="url(#${tone})" opacity=".76"/><circle r="11" fill="url(#${tone})"/><use href="#star"/></g><circle r="3.1" fill="white"/></g>`
}

function render(people, images, count, mobile) {
  const { width, height, stars, lines } = layout(people.length, mobile)
  const limited = count > sponsorLimit && people.length === sponsorLimit
  const labels = []
  const tiles = people.map(({ name, avatar }, i) => {
    const { x, y } = stars[i]
    const { svg, half } = label(name)
    labels.push(`<rect x="${x - half}" y="${y + 13}" height="18" width="${half * 2}" rx="8"/>`)
    return `    <g transform="translate(${x} ${y})"><title>${escapeText(name)}</title>${marker(avatar, i)}${svg}</g>`
  })
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" text-anchor="middle" font-size="13.5" fill="#e3eeff">
  <style>
    text { font-family: system-ui, "PingFang SC", "Microsoft YaHei", sans-serif }
    @media (prefers-reduced-motion: no-preference) {
      @keyframes glimmer {
        0%, 100% { opacity: .56; transform: scale(.9) }
        50% { opacity: 1; transform: scale(1.08) }
      }
      .glow { animation: glimmer var(--period) ease-in-out var(--delay) infinite }
      @keyframes shimmer { 50% { stroke-opacity: .5 } }
      .distant { animation: shimmer 6s ease-in-out infinite }
      #still:target .distant, #still:target .glow { animation: none }
    }
  </style>
  <defs>
    <clipPath id="frame"><rect width="${width}" height="${height}" rx="15"/></clipPath>
    <mask id="clear"><rect width="100%" height="100%" fill="white"/><g fill="black">${labels.join('')}</g></mask>
    <clipPath id="round"><circle r="13"/></clipPath>
    <g id="star" fill="white">
      <path d="M-14 0L-1 1L0 15L1 1L14 0L1 -1L0 -15L-1 -1Z"/>
      <path d="M-7 -7L0 -.65L7 -7L.65 0L7 7L0 .65L-7 7L-.65 0Z" opacity=".66"/>
    </g>
${images.map((src, i) => `    <image id="a${i}" x="-13" y="-13" width="26" height="26" href="${src}"/>`).join('\n')}
  </defs>
  <g id="still" clip-path="url(#frame)">
${nightSky(width, height, mobile)}
    <g mask="url(#clear)" fill="none" stroke="#c4dfff" stroke-opacity=".39" stroke-width=".9">${lines.join('')}</g>
${tiles.join('\n')}
    <text x="${mobile ? 20 : 33}" text-anchor="start" y="${mobile ? (limited ? 29 : 38) : 43}" font-size="${mobile ? 17 : 20}" font-weight="600">感谢 <tspan fill="#ffdcab">${count}</tspan> 位朋友${mobile ? '' : '为 115Master '}发电</text>
${limited ? `    <text x="${mobile ? 20 : width - 155}" y="${mobile ? 49 : 41}" text-anchor="${mobile ? 'start' : 'end'}" font-size="13" fill="#c6d3ea">最近 ${sponsorLimit} 位公开赞助者</text>` : ''}
    <g transform="translate(${width - (mobile ? 64 : 83)} ${mobile ? 32 : 36})">
      <rect x="-49" y="-15" width="98" height="30" rx="15" fill="#f8ddae" fill-opacity=".06" stroke="#ffdda0" stroke-opacity=".3"/>
      <text x="-8" y="5" font-size="13" fill="#ffdfaf">完整名单</text>
      <path d="M23 4l8 -8h-7m7 0v7" stroke="#ffdfaf" stroke-width="1.5" fill="none" stroke-linecap="round"/>
    </g>
  </g>
</svg>
`
}

export async function sponsorWalls(sponsors, fetchImpl, count = sponsors.length) {
  const avatars = new Map()
  const people = sponsors.slice(0, sponsorLimit).map(({ name, avatar }) => {
    const url = thumbnail(avatar)
    if (url && !avatars.has(url))
      avatars.set(url, avatars.size)
    return { name, avatar: avatars.get(url) ?? null }
  })

  const images = []
  for (const url of avatars.keys())
    images.push(await avatarData(url, fetchImpl))

  return { desktop: render(people, images, count, false), mobile: render(people, images, count, true) }
}
