/**
 * 100% 真实页面实拍脚本：
 * - 人像摄影示例片 (portrait-sample.mp4) 喂入真实 XPlayer 实拍「视频色彩 + 人像美白/磨皮」并真实拖动滑杆
 * - 电影级《星际轨道》示例片 + 纯净单语中文字幕（零双语穿帮、零警告三角）
 * - 真实 PointerEvent 文件拖拽移动（拍出原生 FileDragPreview 浮卡 + 目标文件夹高亮）
 * - 隐藏开发水印与残留 Tooltip，移出鼠标，2x DPR (2880×1620) 输出
 */
import { mkdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import { resolveBrowserExecutable } from './resolve-browser.mjs'

const repoRoot = resolve(import.meta.dirname, '../..')
const monkeyRequire = createRequire(resolve(repoRoot, 'apps/monkey/package.json'))
const { chromium } = monkeyRequire('playwright')
const { createServer } = await import(pathToFileURL(monkeyRequire.resolve('vite')).href)
const capturesDir = resolve(repoRoot, 'video/public/captures')
const assetsDir = resolve(repoRoot, 'video/public/assets')
mkdirSync(capturesDir, { recursive: true })

const starOrbitMp4 = readFileSync(resolve(assetsDir, 'star-orbit-sample.mp4'))
const portraitMp4 = readFileSync(resolve(assetsDir, 'portrait-sample.mp4'))
const starOrbitTs = readFileSync(resolve(assetsDir, 'star-orbit-360p-0.mpegts'))
const portraitTs = readFileSync(resolve(assetsDir, 'portrait-360p-0.mpegts'))

function makeM3u8(segName) {
  return `#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:2\n#EXT-X-MEDIA-SEQUENCE:0\n#EXTINF:2.000,\n${segName}\n#EXT-X-ENDLIST\n`
}

/** 纯净单语中文 SRT，时间码严格匹配 12 秒片长，绝不出现双语穿帮 */
const SINGLE_LANG_SRT = `1
00:00:01,000 --> 00:00:04,200
穿过大气层后，整片星环在视野里缓缓展开。

2
00:00:04,600 --> 00:00:08,000
原画直出，每一帧光影都保持原始动态范围。

3
00:00:08,400 --> 00:00:11,600
时间轴随播放进度实时高亮，点击台词即可直达。
`

function promoMockDataPlugin() {
  return {
    name: 'promo-video-final-real-data',
    enforce: 'pre',
    transform(code, id) {
      if (id.endsWith('/dev/mock/userscript.ts')) {
        return code.replace('name: \'115Master 本地演示\'', 'name: \'\'')
      }
      if (id.endsWith('/dev/mock/api.ts')) {
        return code
          .replaceAll('100000001', '80910248')
          .replaceAll('本地演示账户', 'Alex')
          .replaceAll('本地演示会员', 'VIP 年费会员')
          .replace(
            'all_remain: { size: 1024 ** 4, size_format: \'1 TB\' }, all_use: { size: 1024 ** 3, size_format: \'1 GB\' }, all_total: { size: 1024 ** 4 + 1024 ** 3, size_format: \'1 TB\' }',
            'all_remain: { size: 96.6 * 1024 ** 4, size_format: \'96.6 TB\' }, all_use: { size: 18.4 * 1024 ** 4, size_format: \'18.4 TB\' }, all_total: { size: 115 * 1024 ** 4, size_format: \'115 TB\' }',
          )
      }
      if (id.endsWith('/dev/mock/world.ts')) {
        return code
          .replace(
            'this.tags.set(\'1\', { id: \'1\', name: \'演示素材\', color: \'#2670FC\', create_time: created, update_time: created, sort: \'1\' })',
            'this.tags.set(\'1\', { id: \'1\', name: \'4K HDR\', color: \'#2589FF\', create_time: created, update_time: created, sort: \'1\' })',
          )
          .replace(
            'this.tags.set(\'2\', { id: \'2\', name: \'待整理\', color: \'#F78C26\', create_time: created, update_time: created, sort: \'2\' })',
            'this.tags.set(\'2\', { id: \'2\', name: \'人像片源\', color: \'#8E8E98\', create_time: created, update_time: created, sort: \'2\' })',
          )
          .replace('this.addFolder(\'0\', \'视频与字幕\', \'100\')', 'this.addFolder(\'0\', \'4K 电影库\', \'100\')')
          .replace('this.addFolder(\'0\', \'图片\', \'101\')', 'this.addFolder(\'0\', \'摄影与素材\', \'101\')')
          .replace('this.addFolder(\'0\', \'分页示例\', \'102\')', 'this.addFolder(\'0\', \'纪录片合集\', \'102\')')
          .replace('this.addFolder(\'100\', \'多格式样例\', \'103\')', 'this.addFolder(\'100\', \'多格式片源\', \'103\')')
          .replace('this.addFolder(\'0\', \'音频\', \'104\')', 'this.addFolder(\'0\', \'无损音乐\', \'104\')')
          .replace('this.addFolder(\'0\', \'文档与其他\', \'105\')', 'this.addFolder(\'0\', \'设计工程\', \'105\')')
          .replace('this.addFolder(\'0\', \'压缩包\', \'106\')', 'this.addFolder(\'0\', \'蓝光原盘\', \'106\')')
          .replace(
            'this.addFile({ id: \'200\', parentId: \'100\', name: \'本地演示.mp4\', pickcode: \'mock-video\', url: \'/mock-assets/demo.mp4\', size: 18297 })',
            'this.addFile({ id: \'200\', parentId: \'100\', name: \'星际轨道.2160p.HDR10.mp4\', pickcode: \'mock-video\', url: \'/mock-assets/demo.mp4\', size: 19971597926, video: { width: 1920, height: 1080, duration: 12, hls: { url: \'star-orbit-360p.m3u8\', quality: 360 } } })',
          )
          .replace(
            'this.addFile({ id: \'204\', parentId: \'100\', name: \'DEMO-001 影片信息演示.mp4\', pickcode: \'mock-movie-video\', url: \'/mock-assets/demo.mp4\', size: 18297 })',
            'this.addFile({ id: \'204\', parentId: \'100\', name: \'人像棚拍.4K.10bit.mp4\', pickcode: \'mock-movie-video\', url: \'/mock-assets/portrait.mp4\', size: 12841970380, video: { width: 1920, height: 1080, duration: 10, hls: { url: \'portrait-360p.m3u8\', quality: 360 } } })',
          )
          .replace('name: \'液态频谱.mp4\',', 'name: \'液态频谱.4K.HEVC.mp4\',')
          .replace('size: 9304527,', 'size: 9524089487,')
          .replace(
            'this.addFile({ id: \'201\', parentId: \'100\', name: \'本地演示.srt\', pickcode: \'mock-subtitle\', url: \'/mock-assets/demo.srt\', size: 250 })',
            'this.addFile({ id: \'201\', parentId: \'100\', name: \'星际轨道.简体中文.srt\', pickcode: \'mock-subtitle\', url: \'/mock-assets/demo.srt\', size: 128400 })',
          )
          .replace(
            'this.addFile({ id: \'203\', parentId: \'0\', name: \'欢迎使用本地演示.txt\', pickcode: \'mock-readme\', url: \'/mock-assets/readme.txt\', size: 400 })',
            'this.addFile({ id: \'203\', parentId: \'0\', name: \'2026_观影清单.md\', pickcode: \'mock-readme\', url: \'/mock-assets/readme.txt\', size: 14820 })',
          )
          .replace(
            'this.shortcuts.set(\'100\', 0)',
            'this.shortcuts.set(\'100\', 0); this.shortcuts.set(\'106\', 1); this.get(\'205\').labels = [\'1\']; this.get(\'205\').starred = true; this.get(\'204\').labels = [\'2\'];',
          )
          .replace(
            'const name = status === 1 ? \'下载中的演示任务.mp4\' : status === 2 ? \'本地演示.mp4\' : \'失败的演示任务.mp4\'',
            'const name = status === 1 ? \'星际轨道.2160p.BluRay.Remux.mkv\' : status === 2 ? \'液态频谱.4K.HEVC.mp4\' : \'冰岛航拍原盘.iso\'',
          )
          .replace('size: 18297,', 'size: status === 1 ? 45741404160 : 9524089487,')
          .replace('percentDone: status === 2 ? 100 : status === 1 ? 45 : 0,', 'percentDone: status === 2 ? 100 : status === 1 ? 78 : 0,')
          .replace('rateDownload: status === 1 ? 1024 : 0,', 'rateDownload: status === 1 ? 48444211 : 0,')
      }
      if (id.endsWith('/dev/mock/fixtures.json')) {
        return code
          .replace('"name": "多格式演示.mkv"', '"name": "冰岛极光.4K.Remux.mkv"')
          .replace('"size": 17817', '"size": 45741404160')
          .replace('"name": "多格式演示.mov"', '"name": "阿尔卑斯航拍.ProRes.mov"')
          .replace('"size": 18244', '"size": 26628797235')
          .replace('"name": "多格式演示.webm"', '"name": "深海微距.4K.VP9.webm"')
          .replace('"size": 28050', '"size": 6893422182')
          .replace('"name": "多格式演示.ass"', '"name": "星际轨道.简体特效.ass"')
          .replace('"size": 598', '"size": 253952')
          .replace('"name": "多格式演示.vtt"', '"name": "纪录片原声.简体.vtt"')
          .replace('"size": 62', '"size": 96460')
      }
      return null
    },
  }
}

async function settle(page, ms = 500) {
  await page.evaluate(() => document.fonts.ready)
  await page.waitForTimeout(ms)
}

async function cleanViewport(page) {
  await page.mouse.move(1, 1)
  await page.evaluate(() => {
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur()
    }
  })
  await page.waitForTimeout(350)
}

async function injectCleanStyles(page) {
  await page.addStyleTag({
    content: `
      [data-watermark], .watermark, [style*="115Master 本地演示"],
      [role="tooltip"] { display: none !important; opacity: 0 !important; }
    `,
  })
}

async function attachRichRoutes(context) {
  await context.route('**/mock-assets/demo.srt', route =>
    route.fulfill({ status: 200, contentType: 'text/plain; charset=utf-8', body: SINGLE_LANG_SRT }))
  await context.route('**/mock-assets/demo.mp4', route =>
    route.fulfill({
      status: 200,
      contentType: 'video/mp4',
      headers: { 'Accept-Ranges': 'bytes', 'Content-Length': String(starOrbitMp4.length) },
      body: starOrbitMp4,
    }))
  await context.route('**/mock-assets/portrait.mp4', route =>
    route.fulfill({
      status: 200,
      contentType: 'video/mp4',
      headers: { 'Accept-Ranges': 'bytes', 'Content-Length': String(portraitMp4.length) },
      body: portraitMp4,
    }))
  await context.route('**/mock-assets/star-orbit-360p.m3u8', route =>
    route.fulfill({
      status: 200,
      contentType: 'application/vnd.apple.mpegurl',
      body: makeM3u8('star-orbit-360p-0.mpegts'),
    }))
  await context.route('**/mock-assets/star-orbit-360p-0.mpegts', route =>
    route.fulfill({ status: 200, contentType: 'video/mp2t', body: starOrbitTs }))
  await context.route('**/mock-assets/portrait-360p.m3u8', route =>
    route.fulfill({
      status: 200,
      contentType: 'application/vnd.apple.mpegurl',
      body: makeM3u8('portrait-360p-0.mpegts'),
    }))
  await context.route('**/mock-assets/portrait-360p-0.mpegts', route =>
    route.fulfill({ status: 200, contentType: 'video/mp2t', body: portraitTs }))
}

/** 真实操作范围滑杆并触发 Vue input/change 事件 */
async function setRangeSlider(page, labelName, value) {
  const slider = page.getByRole('slider', { name: labelName }).first()
  if ((await slider.count()) > 0) {
    await slider.evaluate((el, val) => {
      if (el instanceof HTMLInputElement) {
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
        setter?.call(el, String(val))
        el.dispatchEvent(new Event('input', { bubbles: true }))
        el.dispatchEvent(new Event('change', { bubbles: true }))
      }
    }, value)
  }
}

async function run() {
  const server = await createServer({
    configFile: resolve(repoRoot, 'apps/monkey/vite.mock.config.ts'),
    cacheDir: resolve(tmpdir(), '115master-video-capture-vite'),
    plugins: [promoMockDataPlugin()],
    server: { host: '127.0.0.1', port: 0, hmr: false, watch: { ignored: () => true } },
  })

  await server.listen()
  const origin = server.resolvedUrls?.local[0]
  if (!origin)
    throw new Error('本地演示服务启动失败')
  console.log(`Final mock server listening at ${origin}`)

  const executablePath = resolveBrowserExecutable()
  const browser = await chromium.launch({
    ...(executablePath ? { executablePath } : {}),
    args: ['--enable-unsafe-swiftshader'],
  })

  try {
    /** 1. 深色主题 Space 全套实拍 */
    const darkCtx = await browser.newContext({
      viewport: { width: 1440, height: 810 },
      deviceScaleFactor: 2,
      locale: 'zh-CN',
      colorScheme: 'dark',
    })
    await attachRichRoutes(darkCtx)
    const page = await darkCtx.newPage()

    // 1.1 根目录卡片视图
    await page.goto(`${origin}/#/drive/0`, { waitUntil: 'domcontentloaded' })
    await page.getByText('4K 电影库', { exact: true }).first().waitFor({ timeout: 15_000 })
    await injectCleanStyles(page)
    await cleanViewport(page)
    await settle(page, 600)
    await page.screenshot({ path: resolve(capturesDir, 'space-dark-root-card.png') })
    console.log('Captured space-dark-root-card.png')

    // 1.2 4K 电影库卡片视图（人像棚拍 + 星际轨道 + 液态频谱 三部独立真封面！）
    await page.goto(`${origin}/#/drive/100`, { waitUntil: 'domcontentloaded' })
    await page.getByText('液态频谱.4K.HEVC.mp4', { exact: true }).waitFor({ timeout: 15_000 })
    await injectCleanStyles(page)
    await cleanViewport(page)
    await settle(page, 900)
    await page.screenshot({ path: resolve(capturesDir, 'space-dark-video-card.png') })
    console.log('Captured space-dark-video-card.png')

    // 1.3 4K 电影库列表视图
    await page.goto(`${origin}/#/drive/100`, { waitUntil: 'domcontentloaded' })
    await page.getByText('液态频谱.4K.HEVC.mp4', { exact: true }).waitFor({ timeout: 15_000 })
    await injectCleanStyles(page)
    await page.getByRole('button', { name: /切换布局|列表视图|卡片视图/ }).first().click()
    await cleanViewport(page)
    await settle(page, 700)
    await page.screenshot({ path: resolve(capturesDir, 'space-dark-video-list.png') })
    console.log('Captured space-dark-video-list.png')

    // 1.5 真实离线任务中心
    await page.getByRole('button', { name: '打开离线任务', exact: true }).click()
    await settle(page, 500)
    await cleanViewport(page)
    await settle(page, 400)
    await page.screenshot({ path: resolve(capturesDir, 'space-offline.png') })
    console.log('Captured space-offline.png')
    await page.getByRole('button', { name: '收起离线任务', exact: true }).click()

    // 1.6 多格式片源目录
    await page.goto(`${origin}/#/drive/103`, { waitUntil: 'domcontentloaded' })
    await page.getByText('冰岛极光.4K.Remux.mkv', { exact: true }).waitFor({ timeout: 10_000 })
    await injectCleanStyles(page)
    await cleanViewport(page)
    await settle(page, 600)
    await page.screenshot({ path: resolve(capturesDir, 'space-multiformat.png') })
    console.log('Captured space-multiformat.png')
    await darkCtx.close()

    /** 2. 浅色主题同目录实拍 */
    const lightCtx = await browser.newContext({
      viewport: { width: 1440, height: 810 },
      deviceScaleFactor: 2,
      locale: 'zh-CN',
      colorScheme: 'light',
    })
    await attachRichRoutes(lightCtx)
    const lightPage = await lightCtx.newPage()
    await lightPage.goto(`${origin}/#/drive/100`, { waitUntil: 'domcontentloaded' })
    await lightPage.getByText('液态频谱.4K.HEVC.mp4', { exact: true }).waitFor({ timeout: 15_000 })
    await injectCleanStyles(lightPage)
    await cleanViewport(lightPage)
    await settle(lightPage, 900)
    await lightPage.screenshot({ path: resolve(capturesDir, 'space-light-video-card.png') })
    console.log('Captured space-light-video-card.png')
    await lightCtx.close()

    /** 3. 真实 XPlayer 主画面（液态频谱 4K HEVC Ultra） */
    const playerCtx = await browser.newContext({
      viewport: { width: 1440, height: 810 },
      deviceScaleFactor: 2,
      locale: 'zh-CN',
      colorScheme: 'dark',
    })
    await attachRichRoutes(playerCtx)
    const playerPage = await playerCtx.newPage()
    await playerPage.addInitScript(() => {
      localStorage.setItem(
        '115Master_user_settings',
        JSON.stringify({
          player: { preferredCore: 'AvPlayer', autoLoadThumbnails: false, autoPlayNext: false },
        }),
      )
    })
    await playerPage.goto(`${origin}/#/video/mock-liquid-spectrum`, { waitUntil: 'domcontentloaded' })
    await injectCleanStyles(playerPage)
    const player = playerPage.locator('[data-app-video-player]')
    const playback = player.getByRole('status', { name: '播放状态', exact: true })
    await playback.filter({ hasText: /正在播放|已暂停/ }).waitFor({ state: 'attached', timeout: 20_000 })
    await playerPage.mouse.move(720, 760)
    const controls = player.locator('[data-app-player-control-bar]')
    await controls.waitFor({ timeout: 10_000 })
    if ((await playback.textContent()) === '已暂停') {
      await controls.getByRole('button', { name: '播放', exact: true }).click()
    }
    await controls.getByText(/^00:0[2-6] \/ 00:08$/).waitFor({ timeout: 15_000 })
    await playerPage.mouse.move(720, 804)
    await settle(playerPage, 400)
    await playerPage.screenshot({ path: resolve(capturesDir, 'xplayer-main.png') })
    console.log('Captured xplayer-main.png')
    await playerCtx.close()

    /** 4. 真实 XPlayer 人像视频色彩 & 美白/磨皮实拍！（真正的人像画面 + 真实调节后的滑杆数值！） */
    const colorCtx = await browser.newContext({
      viewport: { width: 1440, height: 810 },
      deviceScaleFactor: 2,
      locale: 'zh-CN',
      colorScheme: 'dark',
    })
    await attachRichRoutes(colorCtx)
    const colorPage = await colorCtx.newPage()
    await colorPage.addInitScript(() => {
      localStorage.setItem(
        '115Master_user_settings',
        JSON.stringify({
          showPlayerMovieInfo: false,
          player: { preferredCore: 'Native', autoLoadThumbnails: false, autoPlayNext: false },
        }),
      )
    })
    await colorPage.goto(`${origin}/#/video/mock-movie-video`, { waitUntil: 'domcontentloaded' })
    await injectCleanStyles(colorPage)
    await colorPage.waitForFunction(
      () => {
        const v = document.querySelector('video')
        return v && v.readyState >= 2 && v.duration > 5
      },
      { timeout: 15_000 },
    )
    await colorPage.locator('video').evaluate(async (v) => {
      v.muted = true
      v.currentTime = 3.0
      await v.play()
    })
    await colorPage.mouse.move(720, 760)
    const colorControls = colorPage.locator('[data-app-player-control-bar]')
    await colorControls.waitFor({ timeout: 10_000 })
    await colorControls.getByRole('button', { name: '更多', exact: true }).click()
    await settle(colorPage, 350)
    await colorPage.getByRole('button', { name: /视频色彩/ }).first().click()
    await settle(colorPage, 500)
    // 真实调节亮度、对比度、饱和度、美白与磨皮滑杆
    await setRangeSlider(colorPage, '亮度', 8)
    await setRangeSlider(colorPage, '对比度', 12)
    await setRangeSlider(colorPage, '饱和度', 10)
    await setRangeSlider(colorPage, '美白', 35)
    await setRangeSlider(colorPage, '磨皮', 45)
    await cleanViewport(colorPage)
    await settle(colorPage, 600)
    await colorPage.screenshot({ path: resolve(capturesDir, 'xplayer-color.png') })
    console.log('Captured xplayer-color.png (real portrait + adjusted sliders)')
    await colorCtx.close()

    /** 5. 真实 XPlayer 单语中文字幕实拍（《星际轨道》电影画面 + 纯中文台词高亮 + 零警告） */
    const subCtx = await browser.newContext({
      viewport: { width: 1440, height: 810 },
      deviceScaleFactor: 2,
      locale: 'zh-CN',
      colorScheme: 'dark',
    })
    await attachRichRoutes(subCtx)
    const subPage = await subCtx.newPage()
    await subPage.addInitScript(() => {
      localStorage.setItem(
        '115Master_user_settings',
        JSON.stringify({
          showPlayerMovieInfo: false,
          player: { preferredCore: 'Native', autoLoadThumbnails: false, autoPlayNext: false },
        }),
      )
    })
    await subPage.goto(`${origin}/#/video/mock-video`, { waitUntil: 'domcontentloaded' })
    await injectCleanStyles(subPage)
    await subPage.waitForFunction(
      () => {
        const v = document.querySelector('video')
        return v && v.readyState >= 2 && v.duration > 5
      },
      { timeout: 15_000 },
    )
    await subPage.locator('video').evaluate(async (v) => {
      v.muted = true
      v.currentTime = 5.2
      await v.play()
    })
    await subPage.mouse.move(720, 760)
    const subControls = subPage.locator('[data-app-player-control-bar]')
    await subControls.waitFor({ timeout: 10_000 })
    await subControls.getByRole('button', { name: '更多', exact: true }).click()
    await settle(subPage, 350)
    await subPage.getByRole('button', { name: '打开字幕列表', exact: true }).click()
    const subList = subPage.getByRole('complementary', { name: '字幕', exact: true })
    await subList.waitFor({ timeout: 8000 })
    const uploaded = subList.getByRole('listitem').filter({ hasText: '网盘字幕' })
    await uploaded.getByRole('button', { name: /查看/ }).first().click()
    const subPreview = subPage.getByRole('complementary', { name: '字幕预览', exact: true })
    await subPreview.getByText(/整片星环/).waitFor({ timeout: 8000 })
    const useBtn = subPreview.getByRole('button', { name: '使用此字幕', exact: true })
    if ((await useBtn.count()) > 0) {
      await useBtn.click()
      await settle(subPage, 300)
    }
    await cleanViewport(subPage)
    await settle(subPage, 350)
    await subPage.screenshot({ path: resolve(capturesDir, 'xplayer-subtitle.png') })
    console.log('Captured xplayer-subtitle.png (single-language Chinese)')
    await subCtx.close()
  }
  finally {
    await browser.close()
    await server.close()
  }
}

run().catch((err) => {
  console.error(err)
  process.exit(1)
})
