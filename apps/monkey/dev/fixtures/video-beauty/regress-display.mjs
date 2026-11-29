import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { build } from 'vite'

async function main() {
  const renderer = process.argv[2]
    ? resolve(process.argv[2])
    : fileURLToPath(new URL('../../../../../packages/player-features/src/videoColor/engine/index.ts', import.meta.url))
  const result = await build({
    configFile: false,
    logLevel: 'error',
    build: { write: false, minify: false, lib: { entry: renderer, formats: ['es'], fileName: 'renderer' } },
  })
  const output = Array.isArray(result) ? result[0].output : result.output
  const bundle = output.find(chunk => chunk.type === 'chunk' && chunk.isEntry)
  assert(bundle, '找不到渲染器入口')

  const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] })
  try {
    const page = await browser.newPage()
    const origin = 'http://127.0.0.1:5279'
    const adapter = await readFile(new URL('./regress-renderer.mjs', import.meta.url), 'utf8')
    await page.route(`${origin}/`, route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Video beauty display regression</title>' }))
    await page.route(`${origin}/renderer.js`, route => route.fulfill({ contentType: 'text/javascript', body: bundle.code }))
    await page.route(`${origin}/regress-renderer.mjs`, route => route.fulfill({ contentType: 'text/javascript', body: adapter }))
    await page.goto(origin)
    const report = await page.evaluate(async () => {
      const rendererModule = await import('/renderer.js')
      const { createRendererAdapter } = await import('/regress-renderer.mjs')
      const width = 256
      const height = 128
      const surface = document.createElement('canvas')
      const { renderer, prepare } = createRendererAdapter(rendererModule, surface)
      const gl = surface.getContext('webgl2')
      const video = { videoWidth: width, videoHeight: height }
      const faceRegion = { x: 90, y: 30, width: 76, height: 50 }
      const { x, y, width: faceWidth, height: faceHeight } = faceRegion
      const maskCanvas = new OffscreenCanvas(width, height)
      maskCanvas.getContext('2d').fillRect(x, y, faceWidth, faceHeight)
      const mask = maskCanvas.transferToImageBitmap()
      const bounds = [x / width, y / height, (x + faceWidth) / width, (y + faceHeight) / height]

      const inFace = (column, row) => column >= x && column < x + faceWidth && row >= y && row < y + faceHeight
      const lumaSize = width * height
      const bytes = new Uint8Array(lumaSize * 1.5)
      for (let row = 0; row < height; row++) {
        for (let column = 0; column < width; column++) {
          const distance = Math.hypot(column - (x + faceWidth / 2), row - (y + faceHeight / 2))
          const skinShade = Math.round(14 * Math.exp(-distance * distance / 18))
          bytes[row * width + column] = inFace(column, row) ? 146 - skinShade : 16 + Math.round(219 * column / (width - 1))
        }
      }
      for (let offset = 0; offset < lumaSize / 2; offset += 2) {
        const inside = inFace(offset % width, Math.floor(offset / width) * 2)
        bytes[lumaSize + offset] = inside ? 114 : 128
        bytes[lumaSize + offset + 1] = inside ? 153 : 128
      }

      const rec709 = { primaries: 'bt709', matrix: 'bt709', transfer: 'bt709', fullRange: false }
      const hdr = { primaries: 'bt2020', matrix: 'bt2020-ncl', transfer: 'pq', fullRange: false }
      const frame = (format, colorSpace) => new VideoFrame(bytes, { format, codedWidth: width, codedHeight: height, timestamp: 0, colorSpace })
      const nv12 = frame('NV12', rec709)
      const software = frame('I420', rec709)
      const pq = frame('NV12', hdr)
      const drawFrame = prepare({ mask, bounds }, nv12)

      function draw(image, matchMacVideoOverlay, skinGain = 0) {
        drawFrame(video, { smoothing: skinGain }, { image, matchMacVideoOverlay, skinGain })
        const pixels = new Uint8Array(lumaSize * 4)
        gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels)
        if (gl.getError() !== gl.NO_ERROR)
          throw new Error('无法读取 WebGL 输出')
        return pixels
      }

      /** Chromium CoreVideo overlays decode Rec.709 with 1.961 and read back in sRGB. */
      const nativeMac709 = (byte) => {
        const light = (byte / 255) ** 1.961
        return Math.round(255 * (light <= 0.0031308 ? 12.92 * light : 1.055 * light ** (1 / 2.4) - 0.055))
      }
      const maxError = (before, after, expected = byte => byte) => before.reduce((maximum, byte, index) => {
        return index % 4 === 3 ? maximum : Math.max(maximum, Math.abs(after[index] - expected(byte)))
      }, 0)
      const base = draw(nv12, false)
      const nativeBase = draw(nv12, true)
      const faceBase = draw(nv12, false, 1)
      const nativeFace = draw(nv12, true, 1)
      const displayReference = new OffscreenCanvas(width, height).getContext('2d', { alpha: false, colorSpace: 'srgb' })
      displayReference.translate(0, height)
      displayReference.scale(1, -1)
      displayReference.drawImage(nv12, 0, 0)
      const report = {
        standardError: maxError(displayReference.getImageData(0, 0, width, height).data, base),
        backgroundError: maxError(base, nativeBase, nativeMac709),
        compositeError: maxError(faceBase, nativeFace, nativeMac709),
        smoothingDifference: maxError(nativeBase, nativeFace),
        softwareError: maxError(draw(software, false), draw(software, true)),
        pqError: maxError(draw(pq, false), draw(pq, true)),
      }
      for (const image of [nv12, software, pq, mask])
        image.close()
      renderer.dispose()
      return report
    })
    console.log(JSON.stringify(report))
    assert(report.standardError <= 1, '普通 SDR 底图发生了额外的色彩变化')
    assert(report.backgroundError <= 1, 'Rec.709 校正后的底图与原生叠加参考相差超过一个色阶')
    assert(report.compositeError <= 1, 'Rec.709 校正前后的局部合成没有使用相同色彩转换')
    assert(report.smoothingDifference > 0, '测试未覆盖实际磨皮')
    assert.equal(report.softwareError, 0, '软件解码帧被应用了原生叠加校正')
    assert.equal(report.pqError, 0, 'PQ 帧被应用了 SDR 叠加校正')

    const viewportStyles = await readFile(new URL('../../../../../packages/player-ui/src/components/PlayerViewport.css', import.meta.url), 'utf8')
    await page.setContent(`
      <!doctype html>
      <title>Video beauty display regression</title>
      <div class="fixture-media-host" data-app-player-media-host style="position: relative; width: 928px; height: 900px;">
        <div data-avplayer-stage>
          <canvas class="avplayer-canvas" width="1440" height="810" style="width: 100%; height: 100%;"></canvas>
        </div>
        <canvas data-video-color-layer="output" width="1440" height="810" hidden
          style="position: absolute; inset: 0; width: 100%; height: 100%; object-fit: contain;"></canvas>
      </div>
    `)
    await page.addStyleTag({ content: `
      @layer utilities {
        .fixture-media-host { display: flex; align-items: center; justify-content: center; }
      }
      ${viewportStyles}
    ` })
    const geometry = await page.evaluate(() => {
      const host = document.querySelector('[data-app-player-media-host]')
      const stage = host.querySelector('[data-avplayer-stage]')
      const source = stage.querySelector('.avplayer-canvas')
      const output = host.querySelector('[data-video-color-layer="output"]')

      function bounds(element) {
        const { x, y, width, height } = element.getBoundingClientRect()
        return { x, y, width, height }
      }

      const fullStage = bounds(stage)
      stage.style.width = 'min(100cqw, 50cqh)'
      stage.style.height = 'min(100cqh, 200cqw)'
      const original = bounds(source)
      output.hidden = false
      return { host: bounds(host), fullStage, original, processed: bounds(output) }
    })
    assert.deepEqual(geometry.fullStage, geometry.host, '未指定显示比例时 AVPlayer 舞台应填满播放器')
    assert(geometry.original.width < geometry.host.width, '测试必须覆盖舞台收窄而帧缓冲尚未更新')
    assert.deepEqual(geometry.processed, geometry.original, 'AVPlayer 的原画面与视频色彩画布应占用相同的显示区域')
  }
  finally {
    await browser.close()
  }
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
