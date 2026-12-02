/**
 * 实拍 115Master Space 真实文件拖拽移动（同时输出高清静帧 space-drag-move.png 与真实操作过程截图序列）。
 */
import { readFileSync } from 'node:fs'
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

const starOrbitTs = readFileSync(resolve(assetsDir, 'star-orbit-360p-0.mpegts'))
const portraitTs = readFileSync(resolve(assetsDir, 'portrait-360p-0.mpegts'))
function makeM3u8(segName) {
  return `#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:2\n#EXT-X-MEDIA-SEQUENCE:0\n#EXTINF:2.000,\n${segName}\n#EXT-X-ENDLIST\n`
}

function promoPlugin() {
  return {
    name: 'promo-drag-capture',
    enforce: 'pre',
    transform(code, id) {
      if (id.endsWith('/dev/mock/userscript.ts'))
        return code.replace('name: \'115Master 本地演示\'', 'name: \'\'')
      if (id.endsWith('/dev/mock/api.ts')) {
        return code.replace(
          'all_remain: { size: 1024 ** 4, size_format: \'1 TB\' }, all_use: { size: 1024 ** 3, size_format: \'1 GB\' }, all_total: { size: 1024 ** 4 + 1024 ** 3, size_format: \'1 TB\' }',
          'all_remain: { size: 96.6 * 1024 ** 4, size_format: \'96.6 TB\' }, all_use: { size: 18.4 * 1024 ** 4, size_format: \'18.4 TB\' }, all_total: { size: 115 * 1024 ** 4, size_format: \'115 TB\' }',
        )
      }
      if (id.endsWith('/dev/mock/world.ts')) {
        return code
          .replace('this.tags.set(\'1\', { id: \'1\', name: \'演示素材\', color: \'#2670FC\', create_time: created, update_time: created, sort: \'1\' })', 'this.tags.set(\'1\', { id: \'1\', name: \'4K HDR\', color: \'#2589FF\', create_time: created, update_time: created, sort: \'1\' })')
          .replace('this.tags.set(\'2\', { id: \'2\', name: \'待整理\', color: \'#F78C26\', create_time: created, update_time: created, sort: \'2\' })', 'this.tags.set(\'2\', { id: \'2\', name: \'人像片源\', color: \'#8E8E98\', create_time: created, update_time: created, sort: \'2\' })')
          .replace('this.addFolder(\'0\', \'视频与字幕\', \'100\')', 'this.addFolder(\'0\', \'4K 电影库\', \'100\')')
          .replace('this.addFolder(\'100\', \'多格式样例\', \'103\')', 'this.addFolder(\'100\', \'多格式片源\', \'103\')')
          .replace('this.addFolder(\'0\', \'压缩包\', \'106\')', 'this.addFolder(\'0\', \'蓝光原盘\', \'106\')')
          .replace('this.addFile({ id: \'200\', parentId: \'100\', name: \'本地演示.mp4\', pickcode: \'mock-video\', url: \'/mock-assets/demo.mp4\', size: 18297 })', 'this.addFile({ id: \'200\', parentId: \'100\', name: \'星际轨道.2160p.HDR10.mp4\', pickcode: \'mock-video\', url: \'/mock-assets/demo.mp4\', size: 19971597926, video: { width: 1920, height: 1080, duration: 12, hls: { url: \'star-orbit-360p.m3u8\', quality: 360 } } })')
          .replace('this.addFile({ id: \'204\', parentId: \'100\', name: \'DEMO-001 影片信息演示.mp4\', pickcode: \'mock-movie-video\', url: \'/mock-assets/demo.mp4\', size: 18297 })', 'this.addFile({ id: \'204\', parentId: \'100\', name: \'人像棚拍.4K.10bit.mp4\', pickcode: \'mock-movie-video\', url: \'/mock-assets/portrait.mp4\', size: 12841970380, video: { width: 1920, height: 1080, duration: 10, hls: { url: \'portrait-360p.m3u8\', quality: 360 } } })')
          .replace('name: \'液态频谱.mp4\',', 'name: \'液态频谱.4K.HEVC.mp4\',')
          .replace('this.addFile({ id: \'201\', parentId: \'100\', name: \'本地演示.srt\', pickcode: \'mock-subtitle\', url: \'/mock-assets/demo.srt\', size: 250 })', 'this.addFile({ id: \'201\', parentId: \'100\', name: \'星际轨道.简体中文.srt\', pickcode: \'mock-subtitle\', url: \'/mock-assets/demo.srt\', size: 128400 })')
          .replace('this.shortcuts.set(\'100\', 0)', 'this.shortcuts.set(\'100\', 0); this.shortcuts.set(\'106\', 1); this.get(\'205\').labels = [\'1\']; this.get(\'205\').starred = true; this.get(\'204\').labels = [\'2\'];')
      }
      return null
    },
  }
}

async function run() {
  const server = await createServer({
    configFile: resolve(repoRoot, 'apps/monkey/vite.mock.config.ts'),
    cacheDir: resolve(tmpdir(), '115master-video-capture-vite'),
    plugins: [promoPlugin()],
    server: { host: '127.0.0.1', port: 0, hmr: false, watch: { ignored: () => true } },
  })
  await server.listen()
  const origin = server.resolvedUrls?.local[0]
  const executablePath = resolveBrowserExecutable()
  const browser = await chromium.launch({
    ...(executablePath ? { executablePath } : {}),
    args: ['--enable-unsafe-swiftshader'],
  })

  try {
    const ctx = await browser.newContext({
      viewport: { width: 1440, height: 810 },
      deviceScaleFactor: 2,
      locale: 'zh-CN',
      colorScheme: 'dark',
    })
    await ctx.route('**/mock-assets/star-orbit-360p.m3u8', r => r.fulfill({ status: 200, contentType: 'application/vnd.apple.mpegurl', body: makeM3u8('star-orbit-360p-0.mpegts') }))
    await ctx.route('**/mock-assets/star-orbit-360p-0.mpegts', r => r.fulfill({ status: 200, contentType: 'video/mp2t', body: starOrbitTs }))
    await ctx.route('**/mock-assets/portrait-360p.m3u8', r => r.fulfill({ status: 200, contentType: 'application/vnd.apple.mpegurl', body: makeM3u8('portrait-360p-0.mpegts') }))
    await ctx.route('**/mock-assets/portrait-360p-0.mpegts', r => r.fulfill({ status: 200, contentType: 'video/mp2t', body: portraitTs }))

    const page = await ctx.newPage()
    await page.goto(`${origin}/#/drive/100`, { waitUntil: 'domcontentloaded' })
    await page.getByText('液态频谱.4K.HEVC.mp4', { exact: true }).waitFor({ timeout: 15_000 })
    await page.addStyleTag({ content: `[role="tooltip"] { display: none !important; }` })
    await page.evaluate(() => document.fonts.ready)
    await page.waitForTimeout(800)

    /** 1. 先勾选两部 4K 电影进入多选态（关闭视频悬停预览，露出纯净缩略图拖拽区） */
    const cardStar = page.getByRole('listitem').filter({ hasText: '星际轨道.2160p.HDR10.mp4' }).first()
    const cardLiquid = page.getByRole('listitem').filter({ hasText: '液态频谱.4K.HEVC.mp4' }).first()
    await cardStar.hover()
    await cardStar.getByRole('checkbox').click({ force: true })
    await cardLiquid.hover()
    await cardLiquid.getByRole('checkbox').click({ force: true })
    await page.waitForTimeout(300)

    /** 2. 从「星际轨道」缩略图正中心 (FileDndSource) 按住拖向左侧「多格式片源」文件夹，实拍原生 FileDragPreview 与投放高亮！ */
    const thumbEl = cardStar.locator('img').first()
    const folderTarget = page.getByRole('listitem').filter({ hasText: '多格式片源' }).first()
    const sBox = await thumbEl.boundingBox()
    const dBox = await folderTarget.boundingBox()
    if (!sBox || !dBox)
      throw new Error('未找到缩略图拖拽起点或目标文件夹')

    const sx = sBox.x + sBox.width / 2
    const sy = sBox.y + sBox.height / 2
    const dx = dBox.x + dBox.width / 2
    const dy = dBox.y + dBox.height / 2

    await page.mouse.move(sx, sy)
    await page.mouse.down()
    await page.mouse.move(sx - 90, sy + 20, { steps: 10 })
    await page.mouse.move((sx + dx) / 2, (sy + dy) / 2 + 12, { steps: 12 })
    await page.mouse.move(dx, dy, { steps: 12 })
    await page.waitForTimeout(300)
    await page.screenshot({ path: resolve(capturesDir, 'space-drag-move.png') })

    await page.mouse.up()
    await page.waitForTimeout(550)
    await page.mouse.move(1, 1)
    await page.waitForTimeout(250)
    await page.screenshot({ path: resolve(capturesDir, 'space-drag-done.png') })
    console.log('Captured space-drag-move.png & space-drag-done.png')
    await ctx.close()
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
