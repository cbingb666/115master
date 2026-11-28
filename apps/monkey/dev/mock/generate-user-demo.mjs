import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir, rename, rm, writeFile } from 'node:fs/promises'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { createServer } from 'vite'

const repository = new URL('../../../../', import.meta.url)
const demos = new Map([
  ['player', {
    route: '/#/video/mock-liquid-spectrum',
    output: '.github/img/xplayer.jpg',
    capture: capturePlayer,
  }],
])

/**
 * 检查视频区域的颜色，避免黑屏覆盖已有截图。
 * @param {string} jpeg Base64 编码的截图。
 * @returns {Promise<boolean>} 视频区域是否包含足够的彩色像素。
 */
async function hasVideoFrame(jpeg) {
  const bytes = Uint8Array.from(atob(jpeg), char => char.charCodeAt(0))
  const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/jpeg' }))
  const sampleWidth = 32
  const sampleHeight = 18
  const canvas = new OffscreenCanvas(sampleWidth, sampleHeight)
  const context = canvas.getContext('2d')
  context.drawImage(bitmap, 0, 0, sampleWidth, sampleHeight)
  bitmap.close()

  const { data } = context.getImageData(0, 4, sampleWidth, 10)
  let colorfulPixels = 0
  for (let index = 0; index < data.length; index += 4) {
    const red = data[index]
    const green = data[index + 1]
    const blue = data[index + 2]
    if (Math.max(red, green, blue) - Math.min(red, green, blue) > 24)
      colorfulPixels++
  }
  return colorfulPixels > 60
}

/**
 * @param {string} url 本地播放器地址。
 * @returns {Promise<Buffer>} JPEG 截图。
 */
async function capturePlayer(url) {
  const browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH || undefined,
    args: ['--enable-unsafe-swiftshader'],
  })
  try {
    const page = await browser.newPage({
      viewport: { width: 1440, height: 810 },
      locale: 'zh-CN',
      colorScheme: 'dark',
      reducedMotion: 'reduce',
    })
    // 让演示视频直接使用支持 HEVC 软件解码的核心。
    await page.addInitScript(() => {
      localStorage.setItem('115Master_user_settings', JSON.stringify({
        player: { preferredCore: 'AvPlayer', autoLoadThumbnails: false, autoPlayNext: false },
      }))
    })
    const response = await page.goto(url, { waitUntil: 'domcontentloaded' })
    assert(response?.ok(), '无法打开本地播放器演示页')

    const player = page.locator('[data-app-video-player]')
    const playback = player.getByRole('status', { name: '播放状态', exact: true })
    await playback.filter({ hasText: /正在播放|已暂停/ }).waitFor({ state: 'attached' })
    await player.hover()
    const controls = player.locator('[data-app-player-control-bar]')
    await controls.waitFor()
    if (await playback.textContent() === '已暂停')
      await controls.getByRole('button', { name: '播放', exact: true }).click()

    const bounds = await controls.boundingBox()
    assert(bounds, '播放器控制栏应可见')
    // 鼠标留在控制栏的底部留白处，保持控制栏可见。
    await controls.hover({ position: { x: bounds.width / 2, y: bounds.height - 2 } })
    await player.getByRole('heading', { name: /液态频谱/ }).waitFor()
    await page.evaluate(() => document.fonts.ready)
    await controls.getByText(/^00:0[3-5] \/ 00:08$/).waitFor({ timeout: 10_000 })
    await playback.filter({ hasText: '正在播放' }).waitFor({ state: 'attached', timeout: 3_000 })
    const warning = player.getByRole('button', { name: '查看播放警告', exact: true })
    assert.equal(await warning.count(), 0, '播放器有播放警告，保留现有演示截图')
    const screenshot = await player.screenshot({ type: 'jpeg', quality: 92, animations: 'disabled' })
    assert(await page.evaluate(hasVideoFrame, screenshot.toString('base64')), '截图未捕获到液态频谱的画面')
    return screenshot
  }
  finally {
    await browser.close()
  }
}

/** @returns {Promise<string>} 命令输出中的生成文件列表。 */
async function main() {
  const requestedNames = process.argv.slice(2)
  const availableNames = [...demos.keys()]
  const names = requestedNames.length ? requestedNames : availableNames
  const selected = names.map((name) => {
    const demo = demos.get(name)
    assert(demo, `未知的演示项目「${name}」。可选项目为 ${availableNames.join('、')}。`)
    return demo
  })

  const server = await createServer({
    configFile: fileURLToPath(new URL('../../vite.mock.config.ts', import.meta.url)),
    cacheDir: fileURLToPath(new URL('../../node_modules/.vite-mock-user-demo/', import.meta.url)),
    server: { host: '127.0.0.1', port: 0, hmr: false, watch: { ignored: () => true } },
  })

  try {
    await server.listen()
    const origin = server.resolvedUrls?.local[0]
    assert(origin, '本地演示服务没有监听地址')
    for (const { capture, route, output } of selected) {
      const contents = await capture(new URL(route, origin).href)
      const destination = new URL(output, repository)
      const temporary = new URL(`${output}.${randomUUID()}.tmp`, repository)
      await mkdir(new URL('.', destination), { recursive: true })
      try {
        await writeFile(temporary, contents)
        await rename(temporary, destination)
      }
      finally {
        await rm(temporary, { force: true })
      }
    }
    return selected.map(demo => demo.output).join('、')
  }
  finally {
    await server.close()
  }
}

/** TypeScript 插件在 Vite 关闭后仍保留文件监视器，命令在输出完成后退出。 */
main().then(
  outputs => process.stdout.write(`已更新 ${outputs}\n`, () => process.exit(0)),
  error => process.stderr.write(`${error?.stack ?? error}\n`, () => process.exit(1)),
)
