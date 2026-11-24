import assert from 'node:assert/strict'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { build } from 'vite'

async function main() {
  const entry = fileURLToPath(new URL('../../../src/components/XPlayer/videoColor/engine/index.ts', import.meta.url))
  const built = await build({
    configFile: false,
    logLevel: 'error',
    build: { write: false, minify: false, lib: { entry, formats: ['es'], fileName: 'engine' } },
  })
  const output = Array.isArray(built) ? built[0].output : built.output
  const bundle = output.find(chunk => chunk.type === 'chunk' && chunk.isEntry)
  assert(bundle, '找不到色彩引擎入口')

  const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] })
  try {
    const page = await browser.newPage()
    const origin = 'http://127.0.0.1:5279'
    await page.route(`${origin}/`, route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Video color regression</title>' }))
    await page.route(`${origin}/engine.js`, route => route.fulfill({ contentType: 'text/javascript', body: bundle.code }))
    await page.goto(origin)

    const report = await page.evaluate(async () => {
      const {
        compileColorGrade,
        createVideoColorRenderer,
        DEFAULT_COLOR_GRADING,
        NEUTRAL_COLOR_GRADE,
      } = await import('/engine.js')

      const clamp01 = value => Math.max(0, Math.min(1, value))
      const safePow = (base, exp) => base > 0 ? base ** exp : 0

      function applyReferenceGrade(r8, g8, b8, values) {
        let r = r8 / 255
        let g = g8 / 255
        let b = b8 / 255

        if (values.brightness !== 0) {
          const v = values.brightness / 100
          const a = Math.abs(v)
          const gain = v > 0 ? 1 + a * 0.45 : 1 - a * 0.45
          const gamma = v > 0 ? Math.max(0.3, 1 - a * 0.4) : Math.min(2.0, 1 + a * 0.4)
          const lift = v > 0 ? -a * 0.05 : -a * 0.01
          r = clamp01(gain * safePow(r, gamma) + lift)
          g = clamp01(gain * safePow(g, gamma) + lift)
          b = clamp01(gain * safePow(b, gamma) + lift)
        }

        if (values.contrast !== 0) {
          const v = values.contrast / 100
          const slope = v > 0 ? Math.min(2.5, 1 + v * 0.8) : Math.max(0.2, 1 + v * 0.6)
          const intercept = v > 0 ? Math.max(-0.5, (1 - slope) * 0.5) : Math.min(0.4, (1 - slope) * 0.5)
          r = clamp01(r * slope + intercept)
          g = clamp01(g * slope + intercept)
          b = clamp01(b * slope + intercept)
        }

        if (values.highlights !== 0) {
          const delta = (values.highlights / 100) * 0.2
          const adjust = c => c > 0.2 ? clamp01(c + (((c - 0.2) * 1.5) ** 1.5) * delta) : c
          r = adjust(r)
          g = adjust(g)
          b = adjust(b)
        }

        if (values.shadows !== 0) {
          const delta = (values.shadows / 100) * 0.15
          const adjust = c => c < 0.5 ? clamp01(c + ((1 - 2 * c) ** 1.2) * delta) : c
          r = adjust(r)
          g = adjust(g)
          b = adjust(b)
        }

        if (values.colorTemp !== 0) {
          const v = values.colorTemp / 100
          const intensity = Math.abs(v) * 0.3
          let rGain = v > 0 ? 1 + intensity * 0.8 : 1 - intensity * 0.4
          let gGain = v > 0 ? 1 + intensity * 0.3 : 1 - intensity * 0.1
          let bGain = v > 0 ? 1 - intensity * 0.6 : 1 + intensity * 0.6
          const comp = 1 / (0.2126 * rGain + 0.7152 * gGain + 0.0722 * bGain)
          rGain = Math.max(0.5, Math.min(2.0, rGain * comp))
          gGain = Math.max(0.5, Math.min(2.0, gGain * comp))
          bGain = Math.max(0.5, Math.min(2.0, bGain * comp))
          r = clamp01(r * rGain)
          g = clamp01(g * gGain)
          b = clamp01(b * bGain)
        }

        if (values.hue !== 0) {
          const v = values.hue / 100
          const intensity = Math.abs(v) * 0.4
          if (v > 0) {
            r = clamp01(r * (1 + intensity * 0.12) + intensity * 0.01)
            g = clamp01(g * (1 - intensity * 0.08) - intensity * 0.015)
            b = clamp01(b * (1 + intensity * 0.06) + intensity * 0.005)
          }
          else {
            r = clamp01(r * (1 - intensity * 0.1) - intensity * 0.01)
            g = clamp01(g * (1 + intensity * 0.08) + intensity * 0.01)
            b = clamp01(b * (1 - intensity * 0.05) - intensity * 0.005)
          }
        }

        if (values.saturation !== 0) {
          const v = values.saturation / 100
          const mult = Math.max(0.05, Math.min(2.2, v > 0 ? 1 + Math.sqrt(v) * 0.8 : 1 + v * 0.9))
          const rCoeff = 0.2126 * (1 - mult)
          const gCoeff = 0.7152 * (1 - mult)
          const bCoeff = 0.0722 * (1 - mult)
          const protection = mult > 1.3 ? 1 - (mult - 1.3) * 0.1 : 1
          const offset = (mult - 1) * 0.001
          const nextR = clamp01((rCoeff + mult) * protection * r + gCoeff * protection * g + bCoeff * b + offset)
          const nextG = clamp01(rCoeff * r + (gCoeff + mult) * g + bCoeff * b + offset)
          const nextB = clamp01(rCoeff * r + gCoeff * g + (bCoeff + mult) * b + offset)
          r = nextR
          g = nextG
          b = nextB
        }

        if (values.skinWhitening > 0) {
          const intensity = values.skinWhitening / 100
          const midtoneGamma = Math.max(0.8, 1 - intensity * 0.15 * (values.skinRange / 100))
          const midtoneGain = 1 + intensity * 0.05
          r = clamp01(midtoneGain * safePow(r, midtoneGamma))
          g = clamp01(midtoneGain * safePow(g, midtoneGamma))
          b = clamp01(midtoneGain * safePow(b, midtoneGamma))
          r = clamp01(r * (1 + intensity * 0.005))
          g = clamp01(g * (1 - intensity * 0.008))
          b = clamp01(b * (1 + intensity * 0.003))
        }

        return [Math.round(r * 255), Math.round(g * 255), Math.round(b * 255)]
      }

      const surface = document.createElement('canvas')
      const gl = surface.getContext('webgl2', { alpha: false, antialias: false, depth: false })
      const liveFbos = new Set()
      const origCreateFbo = gl.createFramebuffer.bind(gl)
      const origDeleteFbo = gl.deleteFramebuffer.bind(gl)
      gl.createFramebuffer = () => {
        const fbo = origCreateFbo()
        if (fbo)
          liveFbos.add(fbo)
        return fbo
      }
      gl.deleteFramebuffer = (fbo) => {
        liveFbos.delete(fbo)
        return origDeleteFbo(fbo)
      }

      const renderer = createVideoColorRenderer(surface)
      const closeables = []

      function makeBitmap(width, height, pixelAt) {
        const canvas = new OffscreenCanvas(width, height)
        const ctx = canvas.getContext('2d', { colorSpace: 'srgb' })
        const imageData = ctx.createImageData(width, height)
        for (let y = 0; y < height; y++) {
          for (let x = 0; x < width; x++) {
            const [r, g, b, a = 255] = pixelAt(x, y)
            const index = 4 * (y * width + x)
            imageData.data[index] = r
            imageData.data[index + 1] = g
            imageData.data[index + 2] = b
            imageData.data[index + 3] = a
          }
        }
        ctx.putImageData(imageData, 0, 0)
        const bmp = canvas.transferToImageBitmap()
        closeables.push(bmp)
        return { bmp, referenceData: imageData.data }
      }

      function renderAndRead(frame) {
        renderer.draw(frame)
        const error = gl.getError()
        if (error !== gl.NO_ERROR)
          throw new Error(`WebGL 错误: ${error}`)
        const pixels = new Uint8Array(frame.width * frame.height * 4)
        gl.readPixels(0, 0, frame.width, frame.height, gl.RGBA, gl.UNSIGNED_BYTE, pixels)
        if (gl.getError() !== gl.NO_ERROR)
          throw new Error('读取 WebGL 像素失败')
        return {
          pixels,
          rgbAt(x, y) {
            const offset = 4 * ((frame.height - 1 - y) * frame.width + x)
            return [pixels[offset], pixels[offset + 1], pixels[offset + 2]]
          },
        }
      }

      try {
        const width = 256
        const height = 128
        const patches = [
          [0, 0, 0],
          [255, 255, 255],
          [230, 40, 30],
          [35, 210, 50],
          [40, 70, 235],
          [205, 160, 130],
          [24, 18, 30],
          [240, 232, 215],
        ]
        const { bmp: chart, referenceData } = makeBitmap(width, height, (x, y) => {
          if (y < 64)
            return [x, x, x]
          return patches[Math.floor(x / 32)]
        })

        const pointCases = [
          ['neutral', DEFAULT_COLOR_GRADING],
          ['skinRangeOnly', { ...DEFAULT_COLOR_GRADING, skinRange: 100 }],
          ['brightnessPos', { ...DEFAULT_COLOR_GRADING, brightness: 50 }],
          ['brightnessNeg', { ...DEFAULT_COLOR_GRADING, brightness: -50 }],
          ['contrastPos', { ...DEFAULT_COLOR_GRADING, contrast: 60 }],
          ['contrastNeg', { ...DEFAULT_COLOR_GRADING, contrast: -60 }],
          ['highlightsPos', { ...DEFAULT_COLOR_GRADING, highlights: 80 }],
          ['highlightsNeg', { ...DEFAULT_COLOR_GRADING, highlights: -80 }],
          ['shadowsPos', { ...DEFAULT_COLOR_GRADING, shadows: 80 }],
          ['shadowsNeg', { ...DEFAULT_COLOR_GRADING, shadows: -80 }],
          ['colorTempPos', { ...DEFAULT_COLOR_GRADING, colorTemp: 70 }],
          ['colorTempNeg', { ...DEFAULT_COLOR_GRADING, colorTemp: -70 }],
          ['huePos', { ...DEFAULT_COLOR_GRADING, hue: 70 }],
          ['hueNeg', { ...DEFAULT_COLOR_GRADING, hue: -70 }],
          ['saturationPos', { ...DEFAULT_COLOR_GRADING, saturation: 80 }],
          ['saturationNeg', { ...DEFAULT_COLOR_GRADING, saturation: -80 }],
          ['skinWhitening', { ...DEFAULT_COLOR_GRADING, skinWhitening: 80, skinRange: 90 }],
          ['combined', {
            ...DEFAULT_COLOR_GRADING,
            brightness: 25,
            contrast: 30,
            highlights: -40,
            shadows: 45,
            colorTemp: 35,
            hue: -30,
            saturation: 50,
            skinWhitening: 60,
            skinRange: 80,
          }],
        ]

        const pointResults = {}
        for (const [name, values] of pointCases) {
          const grade = compileColorGrade(values)
          const output = renderAndRead({ source: chart, width, height, colorGrade: grade })
          let maxError = 0
          let maxDelta = 0
          for (let y = 0; y < height; y++) {
            for (let x = 0; x < width; x++) {
              const refOffset = 4 * (y * width + x)
              const r0 = referenceData[refOffset]
              const g0 = referenceData[refOffset + 1]
              const b0 = referenceData[refOffset + 2]
              const expected = applyReferenceGrade(r0, g0, b0, values)
              const actual = output.rgbAt(x, y)
              for (let c = 0; c < 3; c++) {
                maxError = Math.max(maxError, Math.abs(actual[c] - expected[c]))
                maxDelta = Math.max(maxDelta, Math.abs(actual[c] - [r0, g0, b0][c]))
              }
            }
          }
          pointResults[name] = {
            maxError,
            maxDelta,
            blackPixel: output.rgbAt(8, 96),
            whitePixel: output.rgbAt(40, 96),
            liveFbos: liveFbos.size,
          }
        }

        const edgeSize = 128
        const { bmp: edgeImage } = makeBitmap(edgeSize, edgeSize, (x, y) => {
          if (y < 64)
            return x < 64 ? [180, 70, 70] : [220, 70, 70]
          return x < 64 ? [70, 90, 180] : [70, 90, 220]
        })

        const fastSharpenOut = renderAndRead({
          source: edgeImage,
          width: edgeSize,
          height: edgeSize,
          colorGrade: compileColorGrade({ ...DEFAULT_COLOR_GRADING, sharpness: 60 }),
        })
        const fastSharpenFbos = liveFbos.size

        const brightOnlyOut = renderAndRead({
          source: edgeImage,
          width: edgeSize,
          height: edgeSize,
          colorGrade: compileColorGrade({ ...DEFAULT_COLOR_GRADING, brightness: 20 }),
        })
        const brightSharpenOut = renderAndRead({
          source: edgeImage,
          width: edgeSize,
          height: edgeSize,
          colorGrade: compileColorGrade({ ...DEFAULT_COLOR_GRADING, brightness: 20, sharpness: 60 }),
        })
        const fboSharpenFbos = liveFbos.size

        renderAndRead({
          source: edgeImage,
          width: edgeSize,
          height: edgeSize,
          colorGrade: compileColorGrade({ ...DEFAULT_COLOR_GRADING, brightness: 20, sharpness: 0 }),
        })
        const afterReleaseSharpenFbos = liveFbos.size

        const flatError = (out, expectedTopLeft, expectedBottomRight) => {
          const tl = out.rgbAt(20, 20)
          const br = out.rgbAt(108, 108)
          return Math.max(
            ...tl.map((v, i) => Math.abs(v - expectedTopLeft[i])),
            ...br.map((v, i) => Math.abs(v - expectedBottomRight[i])),
          )
        }
        const edgeStats = (baseLeft, baseRight, out) => {
          const left = out.rgbAt(63, 20)[0]
          const right = out.rgbAt(64, 20)[0]
          return {
            baseContrast: baseRight - baseLeft,
            contrast: right - left,
            leftDrop: baseLeft - left,
            rightRise: right - baseRight,
            asymmetry: Math.abs((baseLeft - left) - (right - baseRight)),
            topLeft: out.rgbAt(20, 20),
            bottomLeft: out.rgbAt(20, 108),
          }
        }

        const faceRegion = { x: 90, y: 30, width: 76, height: 50 }
        const maskCanvas = new OffscreenCanvas(width, height)
        maskCanvas.getContext('2d').fillRect(faceRegion.x, faceRegion.y, faceRegion.width, faceRegion.height)
        const mask = maskCanvas.transferToImageBitmap()
        closeables.push(mask)
        const bounds = [
          faceRegion.x / width,
          faceRegion.y / height,
          (faceRegion.x + faceRegion.width) / width,
          (faceRegion.y + faceRegion.height) / height,
        ]
        renderer.setSkin({ mask, bounds })

        const inFace = (x, y) => x >= faceRegion.x && x < faceRegion.x + faceRegion.width
          && y >= faceRegion.y && y < faceRegion.y + faceRegion.height
        const lumaSize = width * height
        const nv12Bytes = new Uint8Array(lumaSize * 1.5)
        for (let row = 0; row < height; row++) {
          for (let col = 0; col < width; col++) {
            const spot = Math.round(18 * Math.exp(-(((col - 128) ** 2 + (row - 55) ** 2) / 14)))
            nv12Bytes[row * width + col] = inFace(col, row) ? 148 - spot : 40 + Math.round(160 * col / (width - 1))
          }
        }
        for (let offset = 0; offset < lumaSize / 2; offset += 2) {
          const inside = inFace(offset % width, Math.floor(offset / width) * 2)
          nv12Bytes[lumaSize + offset] = inside ? 114 : 128
          nv12Bytes[lumaSize + offset + 1] = inside ? 153 : 128
        }
        const rec709 = { primaries: 'bt709', matrix: 'bt709', transfer: 'bt709', fullRange: false }
        const nv12 = new VideoFrame(nv12Bytes, { format: 'NV12', codedWidth: width, codedHeight: height, timestamp: 0, colorSpace: rec709 })
        closeables.push(nv12)

        const combinedGrade = compileColorGrade({
          ...DEFAULT_COLOR_GRADING,
          brightness: 15,
          contrast: 20,
          saturation: 25,
          sharpness: 50,
        })
        const baselineCombined = renderAndRead({
          source: nv12,
          width,
          height,
          colorGrade: combinedGrade,
          matchMacVideoOverlay: true,
        })
        const guidedCombined = renderAndRead({
          source: nv12,
          width,
          height,
          colorGrade: combinedGrade,
          matchMacVideoOverlay: true,
          beauty: { kind: 'guided', strength: 1 },
        })
        const guidedCombinedFbos = liveFbos.size

        const ganSize = 64
        const ganPixels = new Float32Array(ganSize * ganSize * 3)
        for (let i = 0; i < ganSize * ganSize; i++) {
          ganPixels[i * 3] = 0.12
          ganPixels[i * 3 + 1] = -0.06
          ganPixels[i * 3 + 2] = 0.08
        }
        const ganCombined = renderAndRead({
          source: nv12,
          width,
          height,
          colorGrade: combinedGrade,
          matchMacVideoOverlay: true,
          beauty: {
            kind: 'gan',
            strength: 1,
            residual: {
              roi: [faceRegion.x, faceRegion.y, Math.max(faceRegion.width, faceRegion.height)],
              rgbDeltas: ganPixels,
              size: ganSize,
            },
          },
        })
        const ganCombinedFbos = liveFbos.size

        function compareRegions(baseOut, beautyOut) {
          let maxInsideDelta = 0
          let maxOutsideError = 0
          for (let y = 0; y < height; y++) {
            for (let x = 0; x < width; x++) {
              const a = baseOut.rgbAt(x, y)
              const b = beautyOut.rgbAt(x, y)
              const diff = Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]), Math.abs(a[2] - b[2]))
              if (x >= faceRegion.x + 4 && x < faceRegion.x + faceRegion.width - 4
                && y >= faceRegion.y + 4 && y < faceRegion.y + faceRegion.height - 4) {
                maxInsideDelta = Math.max(maxInsideDelta, diff)
              }
              else if (x < faceRegion.x - 4 || x >= faceRegion.x + faceRegion.width + 4
                || y < faceRegion.y - 4 || y >= faceRegion.y + faceRegion.height + 4) {
                maxOutsideError = Math.max(maxOutsideError, diff)
              }
            }
          }
          return { maxInsideDelta, maxOutsideError }
        }

        const ganCenterBase = baselineCombined.rgbAt(128, 55)
        const ganCenterAfter = ganCombined.rgbAt(128, 55)

        renderer.trimMemory()
        const afterTrimFbos = liveFbos.size

        renderer.restore()
        const afterRestoreOut = renderAndRead({
          source: chart,
          width,
          height,
          colorGrade: NEUTRAL_COLOR_GRADE,
        })
        let restoreError = 0
        for (let y = 0; y < height; y++) {
          for (let x = 0; x < width; x++) {
            const offset = 4 * (y * width + x)
            const actual = afterRestoreOut.rgbAt(x, y)
            restoreError = Math.max(
              restoreError,
              Math.abs(actual[0] - referenceData[offset]),
              Math.abs(actual[1] - referenceData[offset + 1]),
              Math.abs(actual[2] - referenceData[offset + 2]),
            )
          }
        }

        renderer.dispose()
        renderer.dispose()

        return {
          pointResults,
          sharpness: {
            fastPath: {
              liveFbos: fastSharpenFbos,
              flatError: flatError(fastSharpenOut, [180, 70, 70], [70, 90, 220]),
              edge: edgeStats(180, 220, fastSharpenOut),
            },
            fboPath: {
              liveFbos: fboSharpenFbos,
              afterReleaseFbos: afterReleaseSharpenFbos,
              flatError: flatError(brightSharpenOut, brightOnlyOut.rgbAt(20, 20), brightOnlyOut.rgbAt(108, 108)),
              edge: edgeStats(brightOnlyOut.rgbAt(63, 20)[0], brightOnlyOut.rgbAt(64, 20)[0], brightSharpenOut),
            },
          },
          combined: {
            guided: { ...compareRegions(baselineCombined, guidedCombined), liveFbos: guidedCombinedFbos },
            gan: {
              ...compareRegions(baselineCombined, ganCombined),
              liveFbos: ganCombinedFbos,
              centerRedDelta: ganCenterAfter[0] - ganCenterBase[0],
              centerGreenDelta: ganCenterAfter[1] - ganCenterBase[1],
            },
            afterTrimFbos,
            restoreError,
            afterDisposeFbos: liveFbos.size,
          },
        }
      }
      finally {
        for (const item of closeables)
          item.close()
        renderer.dispose()
      }
    })

    console.log(JSON.stringify(report))

    assert.equal(report.pointResults.neutral.maxError, 0, '中性参数下 WebGL 输出必须与 2D sRGB 参考完全一致')
    assert.equal(report.pointResults.skinRangeOnly.maxError, 0, '仅调整肤色范围且美白为 0 时必须保持 0 误差')

    for (const [name, metrics] of Object.entries(report.pointResults)) {
      assert(metrics.maxError <= 1, `调色阶段 ${name} 与参考数学偏差超过 1 个色阶 (${metrics.maxError})`)
      assert.equal(metrics.liveFbos, 0, `纯点调色阶段 ${name} 不应分配 FBO`)
      if (name !== 'neutral' && name !== 'skinRangeOnly')
        assert(metrics.maxDelta > 0, `调色阶段 ${name} 未产生可见色彩变化`)
    }

    const { fastPath, fboPath } = report.sharpness
    assert.equal(fastPath.liveFbos, 0, '纯锐化快速路径不应分配 FBO')
    assert(fastPath.flatError <= 1, '纯锐化快速路径改变了均匀纯色区域')
    assert(fastPath.edge.contrast > fastPath.edge.baseContrast, '纯锐化快速路径未增强边缘对比度')
    assert(fastPath.edge.leftDrop > 0 && fastPath.edge.rightRise > 0 && fastPath.edge.asymmetry <= 1, '纯锐化快速路径边缘增强不对称')
    assert(fastPath.edge.topLeft[0] > fastPath.edge.topLeft[2] + 80 && fastPath.edge.bottomLeft[2] > fastPath.edge.bottomLeft[0] + 80, '纯锐化快速路径垂直方向翻转错误')

    assert.equal(fboPath.liveFbos, 1, '复合锐化路径应仅分配 1 个锐化 FBO')
    assert.equal(fboPath.afterReleaseFbos, 0, '锐化归零后应立即释放锐化 FBO')
    assert(fboPath.flatError <= 1, 'FBO 锐化路径改变了均匀纯色区域')
    assert(fboPath.edge.contrast > fboPath.edge.baseContrast, 'FBO 锐化路径未增强边缘对比度')
    assert(fboPath.edge.leftDrop > 0 && fboPath.edge.rightRise > 0 && fboPath.edge.asymmetry <= 1, 'FBO 锐化路径边缘增强不对称')
    assert(fboPath.edge.topLeft[0] > fboPath.edge.topLeft[2] + 80 && fboPath.edge.bottomLeft[2] > fboPath.edge.bottomLeft[0] + 80, 'FBO 锐化路径垂直方向翻转错误')

    const { guided, gan, afterTrimFbos, restoreError, afterDisposeFbos } = report.combined
    assert.equal(guided.liveFbos, 3, '引导滤波美颜 + 锐化应使用 2 个网格 FBO + 1 个锐化 FBO')
    assert(guided.maxInsideDelta > 0, '引导滤波美颜叠加调色与锐化后未在肤色区生效')
    assert.equal(guided.maxOutsideError, 0, '引导滤波美颜叠加调色与锐化影响了肤色遮罩外像素')

    assert.equal(gan.liveFbos, 1, '切换到 GAN 后应释放引导滤波网格 FBO，仅保留 1 个锐化 FBO')
    assert(gan.maxInsideDelta > 0, 'GAN 残差叠加调色与锐化后未在肤色区生效')
    assert.equal(gan.maxOutsideError, 0, 'GAN 残差叠加调色与锐化影响了肤色遮罩外像素')
    assert(gan.centerRedDelta > 0 && gan.centerGreenDelta < 0, 'GAN 合成残差方向不符合预期')

    assert.equal(afterTrimFbos, 0, 'trimMemory 应释放所有中间 FBO')
    assert.equal(restoreError, 0, 'restore 后中性渲染应保持 0 误差')
    assert.equal(afterDisposeFbos, 0, 'dispose 后不应残留 FBO')
  }
  finally {
    await browser.close()
  }
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
