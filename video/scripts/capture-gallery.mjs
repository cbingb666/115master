/**
 * 实拍 115Master 原生「图片画廊」（ImagePreviewer + Lightbox）：
 * 注入 5 张高质感冷调摄影样张至「摄影与素材」目录 (#/drive/101)，
 * 实拍：大图原图预览 (gallery-view-1.png) -> 缩略图条切图 (gallery-view-2.png) -> 真实放大细节 (gallery-zoom.png)。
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

const photoIceland = readFileSync(resolve(assetsDir, 'photo-iceland.jpg'))
const photoMuseum = readFileSync(resolve(assetsDir, 'photo-museum.jpg'))
const photoOcean = readFileSync(resolve(assetsDir, 'photo-ocean.jpg'))
const photoPortrait = readFileSync(resolve(assetsDir, 'portrait-beauty-sample.jpg'))
const photoAlpine = readFileSync(resolve(assetsDir, 'photo-alpine.jpg'))

function galleryMockPlugin() {
  return {
    name: 'promo-gallery-real-photos',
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
          .replace('this.addFolder(\'0\', \'图片\', \'101\')', 'this.addFolder(\'0\', \'摄影与素材\', \'101\')')
          .replace(
            'this.addFile({ id: \'202\', parentId: \'101\', name: \'演示图片.svg\', pickcode: \'mock-image\', url: \'/mock-assets/demo.svg\', size: 2048 })',
            'this.addFile({ id: \'202\', parentId: \'101\', name: \'冰岛极光倒影.jpg\', pickcode: \'mock-image\', url: \'/mock-assets/photo-iceland.jpg\', size: 14820400 })',
          )
      }
      if (id.endsWith('/dev/mock/fixtures.json')) {
        return code
          .replace('"name": "横向图片.jpg"', '"name": "极简美术馆光影.jpg"')
          .replace('"url": "/mock-assets/sample.jpg"', '"url": "/mock-assets/photo-museum.jpg"')
          .replace('"size": 8446', '"size": 12450800')
          .replace('"name": "透明竖图.png"', '"name": "北极海浪航拍.jpg"')
          .replace('"url": "/mock-assets/sample.png"', '"url": "/mock-assets/photo-ocean.jpg"')
          .replace('"size": 3208', '"size": 16204100')
          .replace('"name": "风景比例.webp"', '"name": "人像棚拍精修.jpg"')
          .replace('"url": "/mock-assets/sample.webp"', '"url": "/mock-assets/photo-portrait.jpg"')
          .replace('"size": 1576', '"size": 9840200')
          .replace('"name": "循环动画.gif"', '"name": "阿尔卑斯雪峰.jpg"')
          .replace('"url": "/mock-assets/animated.gif"', '"url": "/mock-assets/photo-alpine.jpg"')
          .replace('"size": 2333', '"size": 18420000')
      }
      return null
    },
  }
}

async function run() {
  const server = await createServer({
    configFile: resolve(repoRoot, 'apps/monkey/vite.mock.config.ts'),
    cacheDir: resolve(tmpdir(), '115master-video-gallery-vite'),
    plugins: [galleryMockPlugin()],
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
    await ctx.route('**/mock-assets/photo-iceland.jpg', r => r.fulfill({ status: 200, contentType: 'image/jpeg', body: photoIceland }))
    await ctx.route('**/mock-assets/photo-museum.jpg', r => r.fulfill({ status: 200, contentType: 'image/jpeg', body: photoMuseum }))
    await ctx.route('**/mock-assets/photo-ocean.jpg', r => r.fulfill({ status: 200, contentType: 'image/jpeg', body: photoOcean }))
    await ctx.route('**/mock-assets/photo-portrait.jpg', r => r.fulfill({ status: 200, contentType: 'image/jpeg', body: photoPortrait }))
    await ctx.route('**/mock-assets/photo-alpine.jpg', r => r.fulfill({ status: 200, contentType: 'image/jpeg', body: photoAlpine }))

    const page = await ctx.newPage()
    await page.goto(`${origin}/#/drive/101`, { waitUntil: 'domcontentloaded' })
    await page.getByText('冰岛极光倒影.jpg', { exact: true }).waitFor({ timeout: 15_000 })
    await page.addStyleTag({ content: `[role="tooltip"] { display: none !important; }` })
    await page.evaluate(() => document.fonts.ready)
    await page.waitForTimeout(700)

    // 1. 打开真实图片画廊：冰岛极光倒影.jpg，等待原图解码与「原图」标识就绪
    await page.getByText('冰岛极光倒影.jpg', { exact: true }).click()
    const gallery = page.getByRole('dialog')
    await gallery.waitFor({ timeout: 10_000 })
    const img1 = gallery.getByRole('img', { name: '冰岛极光倒影.jpg', exact: true })
    await img1.waitFor({ timeout: 10_000 })
    await img1.evaluate(el => el.decode())
    await gallery.getByRole('img', { name: '原图', exact: true }).waitFor({ timeout: 8000 })
    await page.mouse.move(1, 1)
    await page.waitForTimeout(450)
    await page.screenshot({ path: resolve(capturesDir, 'gallery-view-1.png') })
    console.log('Captured gallery-view-1.png (冰岛极光倒影.jpg)')

    // 2. 直接按键盘右方向键，从 3/5 (冰岛极光倒影.jpg) 丝滑切到 4/5 (极简美术馆光影.jpg)
    await page.keyboard.press('ArrowRight')
    const img2 = gallery.getByRole('img', { name: '极简美术馆光影.jpg', exact: true })
    await img2.waitFor({ timeout: 8000 })
    await img2.evaluate(el => el.decode())
    await gallery.getByRole('img', { name: '原图', exact: true }).waitFor({ timeout: 8000 }).catch(() => {})
    await page.mouse.move(1, 1)
    await page.waitForTimeout(600)
    await page.screenshot({ path: resolve(capturesDir, 'gallery-view-2.png') })
    console.log('Captured gallery-view-2.png (极简美术馆光影.jpg)')

    // 3. 切到 1/5 (阿尔卑斯雪峰.jpg) 并执行真实双指缩放至 ~1.95× 沉浸查看雪脊细节
    await gallery.getByRole('button', { name: 'Slide to #1', exact: true }).click()
    const alpineImg = gallery.getByRole('img', { name: '阿尔卑斯雪峰.jpg', exact: true })
    await alpineImg.waitFor({ timeout: 8000 })
    await alpineImg.evaluate(el => el.decode())
    await gallery.getByRole('img', { name: '原图', exact: true }).waitFor({ timeout: 8000 }).catch(() => {})
    await page.waitForTimeout(450)
    const bounds = await alpineImg.boundingBox()
    if (!bounds)
      throw new Error('阿尔卑斯雪峰.jpg boundingBox not found')

    const cx = bounds.x + bounds.width / 2
    const cy = bounds.y + bounds.height / 2
    const touch = await page.context().newCDPSession(page)
    try {
      const fingers = r => [{ id: 1, x: cx - r, y: cy }, { id: 2, x: cx + r, y: cy }]
      await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: fingers(40) })
      await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: fingers(78) })
      await page.evaluate(() => new Promise(requestAnimationFrame))
      const pinched = await alpineImg.boundingBox()
      if (!pinched || pinched.width < bounds.width * 1.5) {
        throw new Error(`Pinch zoom did not scale image: before=${bounds.width}, after=${pinched?.width}`)
      }
      await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
      console.log(`Pinch zoom verified: ${bounds.width.toFixed(0)}px -> ${pinched.width.toFixed(0)}px (${(pinched.width / bounds.width).toFixed(2)}x)`)
    }
    finally {
      await touch.detach()
    }
    await page.mouse.move(1, 1)
    await page.waitForTimeout(400)
    await page.screenshot({ path: resolve(capturesDir, 'gallery-zoom.png') })
    console.log('Captured gallery-zoom.png (阿尔卑斯雪峰.jpg zoomed)')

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
