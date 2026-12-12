import { Buffer } from 'node:buffer'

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
  if (!/^https:\/\/pic\d+\.afdiancdn\.com$/.test(url.origin))
    return null

  return `${url.origin}${url.pathname}?imageView2/1/w/112/h/112/format/png`
}

function label(name) {
  const width = Array.from(name).reduce((sum, char) => sum + (char.codePointAt(0) < 128 ? 0.6 : 1), 0)
  const fit = width > 9 ? ' textLength="114" lengthAdjust="spacingAndGlyphs"' : ''
  return `<text y="74"${fit}>${escapeText(name)}</text>`
}

function render(people, images, columns) {
  const cell = 128
  const rows = Math.ceil(people.length / columns)
  const width = cell * columns
  const height = Math.max(1, rows * 96 - 12)
  const tiles = people.map(({ name, avatar }, i) => {
    const row = Math.floor(i / columns)
    const size = Math.min(people.length - row * columns, columns)
    const x = (width - size * cell) / 2 + cell * (i % columns + 0.5)
    const portrait = avatar === null
      ? '<circle cy="28" r="27" fill="#8664d5"/><path fill="#fff" d="M0 37l-9-9a6 6 0 0 1 9-8 6 6 0 0 1 9 8Z"/>'
      : `<use href="#a${avatar}" clip-path="url(#round)"/>`
    return `  <g transform="translate(${x} ${row * 96})">${portrait}${label(name)}</g>`
  })

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
  <style>
    text { font: 13px -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif; fill: #464e5a; text-anchor: middle }
    @media (prefers-color-scheme: dark) { text { fill: #c9d1d9 } }
  </style>
  <defs>
    <clipPath id="round"><circle cy="28" r="27"/></clipPath>
${images.map((src, i) => `    <image id="a${i}" x="-27" y="1" width="54" height="54" href="${src}"/>`).join('\n')}
  </defs>
${tiles.join('\n')}
</svg>
`
}

export async function sponsorWalls(sponsors, fetchImpl) {
  const avatars = new Map()
  const people = sponsors.map(({ name, avatar }) => {
    const url = thumbnail(avatar)
    if (url && !avatars.has(url))
      avatars.set(url, avatars.size)
    return { name, avatar: avatars.get(url) ?? null }
  })

  const images = []
  for (const url of avatars.keys())
    images.push(await avatarData(url, fetchImpl))

  return { desktop: render(people, images, 6), mobile: render(people, images, 3) }
}
