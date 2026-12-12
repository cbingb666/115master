import { copyFileSync, mkdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { resolveBrowserExecutable } from './resolve-browser.mjs'

const root = resolve(import.meta.dirname, '..')
const app = resolve(root, '../apps/monkey')
const fromApp = createRequire(resolve(app, 'package.json'))
const { chromium } = fromApp('playwright')
const { createServer } = await import(pathToFileURL(fromApp.resolve('vite')).href)
const output = resolve(root, 'out/plates')
mkdirSync(output, { recursive: true })

const movies = [
  ['潮汐之间.mkv', 'ocean', 0],
  ['赤道以北.mov', 'planet3', 1],
  ['白夜尽头.mp4', 'iceland', 0],
  ['月背来信.mkv', 'planet5', 1],
  ['光的形状.mov', 'museum', 2],
  ['逐光.mp4', 'orbit', 1],
  ['山海边界.mkv', 'alpine', 0],
  ['失重时刻.mp4', 'planet4', 1],
  ['沉默的海洋.mkv', 'planet6', 1],
  ['初见.mp4', 'portrait', 2],
  ['浮光.mov', 'tide', 2],
  ['明日航线.mkv', 'dawn', 1],
]
const labels = [['自然', '#28B79C'], ['科幻', '#339CFF'], ['艺术', '#F69948']]

/** 只在本地 Vite 服务中注入片库和封面缓存，保留 Space 原有的操作与布局。 */
function library(world, titles, tags) {
  world.nodes.clear()
  world.shortcuts.clear()
  world.tags.clear()
  world.offline.clear()
  for (const [i, [name, color]] of tags.entries()) {
    const id = String(i + 1)
    world.tags.set(id, { id, name, color, sort: id, create_time: 1781280000, update_time: 1781280000 })
  }
  for (const [i, folder] of ['我的片库', '旅行相册', '音乐现场'].entries()) {
    const id = world.addFolder('0', folder, String(100 + i))
    world.shortcuts.set(id, i)
  }
  for (const [i, [name, pickcode, tag]] of titles.entries()) {
    const file = world.addFile({
      parentId: '100',
      id: String(200 + i),
      name,
      pickcode,
      url: '/film/proxy.mp4',
      size: pickcode === 'orbit' ? 851476198 : 3125049107 + i * 691723429,
      video: { width: 1920, height: 1080, hls: { quality: 360, url: '/mock-assets/demo.m3u8' }, duration: pickcode === 'orbit' ? 390 : 3252 + i * 257 },
    })
    file.created = file.modified = 1781280000 - i * 14021
    file.labels = [String(tag + 1)]
  }
  world.addFile({ parentId: '100', name: '逐光.zh-CN.srt', url: '/film/zh.srt', size: 6480 })
}

const plugin = {
  name: 'film-library',
  enforce: 'pre',
  transform(code, id) {
    if (id.endsWith('/dev/mock/world.ts')) {
      return code.replace('return new MockWorld(scenario)', `
        const world = new MockWorld(scenario)
        ;(${library.toString()})(world, ${JSON.stringify(movies)}, ${JSON.stringify(labels)})
        return world`)
    }
    if (id.endsWith('/dev/mock/userscript.ts'))
      return code.replace('115Master 本地演示', '')
    if (id.endsWith('/dev/mock/api.ts'))
      return code.replace('all_use: { size: 1024 ** 3', 'all_use: { size: 628 * 1024 ** 3').replace('all_remain: { size: 1024 ** 4', 'all_remain: { size: 396 * 1024 ** 3')
    if (id.endsWith('/components/FileItem/useFileItem.tsx')) {
      return code.replace(/\? useSmartVideoCover\(coverOptions,[\s\S]*?\}\)/, `? {
        videoCover: { isReady: true, state: [{ img: '/film/' + data.value.pc + '.jpg', width: 832, height: 468 }] }
      }`)
    }
  },
}

const srt = [
  ['00:36', '00:42', '我们跟着星光，一路向北。'],
  ['01:12', '01:24', '我们正在穿过星环。'],
  ['02:15', '02:19', '还要等多久？'],
  ['03:41', '03:46', '再等一会儿。'],
  ['04:36', '04:40', '是日出。我们赶上了。'],
  ['04:52', '04:58', '原来这就是家的颜色。'],
  ['05:18', '05:23', '我们该回去了。'],
].map(([start, end, line], i) => `${i + 1}\n00:${start},000 --> 00:${end},000\n${line}\n`).join('\n')

/** 用固定时长的轻量代理片源进行真实快览与字幕跳转，合成时替换为对应的镜头。 */
const proxy = readFileSync(resolve(root, 'assets/preview-clock.mp4'))

const server = await createServer({
  configFile: resolve(app, 'vite.mock.config.ts'),
  cacheDir: resolve(root, 'node_modules/.vite-film'),
  plugins: [plugin],
  server: { host: '127.0.0.1', port: 0, hmr: false, watch: { ignored: () => true } },
})
await server.listen()
const origin = server.resolvedUrls.local[0]
const browser = await chromium.launch({ executablePath: resolveBrowserExecutable(), args: ['--enable-unsafe-swiftshader'] })
const page = await browser.newPage({ viewport: { width: 1280, height: 790 }, deviceScaleFactor: 3, locale: 'zh-CN', colorScheme: 'dark' })
await page.route('**/film/*', async (route) => {
  const file = new URL(route.request().url()).pathname.split('/').pop()
  if (file === 'zh.srt')
    return route.fulfill({ body: srt, contentType: 'text/plain; charset=utf-8' })
  if (file === 'proxy.mp4') {
    const offset = Number(route.request().headers().range?.match(/bytes=(\d+)/)?.[1] ?? 0)
    return route.fulfill({
      status: 206,
      headers: { 'Accept-Ranges': 'bytes', 'Content-Range': `bytes ${offset}-${proxy.length - 1}/${proxy.length}` },
      body: proxy.subarray(offset),
      contentType: 'video/mp4',
    })
  }
  const photo = ['ocean.jpg', 'iceland.jpg', 'alpine.jpg', 'museum.jpg'].includes(file)
  const path = file === 'portrait.jpg' ? 'assets/portrait-beauty-sample.jpg' : photo ? `assets/photo-${file}` : `film/covers/${file}`
  return route.fulfill({ path: resolve(root, 'public', path) })
})
await page.addInitScript(() => {
  localStorage.setItem('115Master_user_settings', JSON.stringify({
    showPlayerMovieInfo: false,
    player: { preferredCore: 'Native', autoLoadThumbnails: false, autoPlayNext: false },
  }))
})
const wait = ms => page.waitForTimeout(ms)
async function snap(name, clip) {
  await page.evaluate(() => document.fonts.ready)
  await wait(450)
  await page.screenshot({ path: resolve(output, `${name}.png`), clip, omitBackground: true })
}

page.on('pageerror', e => console.error(e))
page.setDefaultTimeout(12000)
try {
  await page.goto(`${origin}#/drive/100`, { waitUntil: 'domcontentloaded' })
  await page.getByText('逐光.mp4', { exact: true }).first().waitFor()
  await page.addStyleTag({ content: '[role=tooltip]{display:none!important}' })
  await wait(650)
  await snap('library')
  const tag = page.getByText('科幻', { exact: true }).first()
  console.log('tag', await tag.boundingBox())
  await tag.click()
  await page.mouse.move(0, 0)
  await wait(550)
  await snap('tag')
  const target = page.getByAltText('逐光.mp4 视频封面').last()
  console.log('cover', await target.boundingBox())
  await target.hover()
  await wait(1550)
  await page.locator('[data-video-quick-preview=ready]').waitFor()
  const mute = page.getByRole('button', { name: '快览声音' })
  const muteBox = await mute.boundingBox()
  await page.addStyleTag({ content: '[data-video-quick-preview=ready] *:not(button,svg,path,use) {visibility:hidden} [aria-label=快览声音], [aria-label=快览声音] * { visibility:visible!important }' })
  await snap('mute', muteBox)
  await page.mouse.move(1, 1)
  await wait(300)
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.goto(`${origin}#/video/orbit`, { waitUntil: 'domcontentloaded' })
  await page.waitForFunction(() => document.querySelector('video')?.duration > 10)
  await wait(560)
  await page.locator('video').first().evaluate(async (v) => {
    v.muted = true
    v.currentTime = 72
    await v.play()
  })
  await page.mouse.move(615, 510)
  await wait(400)
  await page.addStyleTag({ content: `
    video, [data-app-player-progress-track] { visibility: hidden !important }
    *:has(video) { background: transparent !important }
    [data-app-player-control-bar] [data-canplay] { color: transparent !important }
    [role=tooltip] { display: none !important }
  ` })
  await snap('player')
  const more = page.getByRole('button', { name: '更多', exact: true }).last()
  await more.click()
  await wait(320)
  await page.getByRole('button', { name: '打开字幕列表', exact: true }).click()
  const list = page.getByRole('complementary', { name: '字幕', exact: true })
  await list.getByRole('listitem').filter({ hasText: '网盘字幕' }).getByRole('button', { name: /查看/ }).first().click()
  const panel = page.getByRole('complementary', { name: '字幕预览', exact: true })
  await panel.getByText(/日出/).waitFor()
  const use = panel.getByRole('button', { name: '使用此字幕', exact: true })
  if (await use.count())
    await use.click()
  await page.mouse.move(1, 1)
  await wait(400)
  const side = { x: 768, y: 0, width: 512, height: 720 }
  await snap('sub', side)
  await panel.getByRole('button', { name: '搜索台词', exact: true }).click()
  await wait(400)
  await page.mouse.move(1, 1)
  await snap('query', side)
  await panel.locator('input:visible').first().fill('日出')
  await wait(600)
  const line = panel.getByText(/我们赶上了/).first()
  await snap('found', side)
  await line.hover()
  const play = panel.getByRole('button', { name: /从 00:04:36/ })
  console.log('play', await play.boundingBox())
  await snap('search', side)
  await play.click()
  await page.mouse.move(1, 1)
  await page.waitForFunction(() => document.querySelector('video')?.currentTime >= 276)
  console.log('jump', await page.locator('video').first().evaluate(v => v.currentTime))
  await snap('seek', side)
  await panel.getByRole('button', { name: '关闭字幕内容面板', exact: true }).click()
  await wait(400)
  await page.mouse.move(650, 615)
  await more.click()
  await wait(400)
  await page.getByRole('button', { name: /视频色彩/ }).first().click()
  await page.mouse.move(2, 2)
  await wait(400)
  await snap('color', side)
  const sat = page.getByRole('slider', { name: '饱和度', exact: true })
  await sat.evaluate((el) => {
    el.value = '-100'
    el.dispatchEvent(new Event('input', { bubbles: true }))
    el.dispatchEvent(new Event('change', { bubbles: true }))
  })
  await snap('mono', side)
  const dest = resolve(root, 'public/film/ui')
  mkdirSync(dest, { recursive: true })
  for (const name of ['library', 'tag', 'mute', 'player', 'sub', 'query', 'found', 'search', 'seek', 'color', 'mono']) {
    const file = `${name}.png`
    copyFileSync(resolve(output, file), resolve(dest, file))
  }
}
catch (e) {
  await snap('error')
  console.log((await page.locator('body').textContent())?.slice(0, 700))
  throw e
}
finally {
  await browser.close()
  await server.close()
}
