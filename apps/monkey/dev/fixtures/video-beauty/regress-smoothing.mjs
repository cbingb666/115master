import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { build } from 'vite'

async function main() {
  const entry = process.argv[2]
    ? resolve(process.argv[2])
    : fileURLToPath(new URL('../../../../../packages/player-features/src/videoColor/engine/index.ts', import.meta.url))
  const built = await build({
    configFile: false,
    logLevel: 'error',
    build: { write: false, minify: false, lib: { entry, formats: ['es'] } },
  })
  const output = Array.isArray(built) ? built[0].output : built.output
  const bundle = output.find(chunk => chunk.type === 'chunk' && chunk.isEntry)
  assert(bundle)

  const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] })
  try {
    const page = await browser.newPage()
    const origin = 'http://127.0.0.1:5279'
    const adapter = await readFile(new URL('./regress-renderer.mjs', import.meta.url), 'utf8')
    await page.route(`${origin}/`, route => route.fulfill({ contentType: 'text/html', body: '' }))
    await page.route(`${origin}/renderer.js`, route => route.fulfill({ contentType: 'text/javascript', body: bundle.code }))
    await page.route(`${origin}/regress-renderer.mjs`, route => route.fulfill({ contentType: 'text/javascript', body: adapter }))
    await page.goto(origin)
    const report = await page.evaluate(async () => {
      const rendererModule = await import('/renderer.js')
      const { createRendererAdapter } = await import('/regress-renderer.mjs')
      const canvas = document.createElement('canvas')
      const { renderer, prepare } = createRendererAdapter(rendererModule, canvas)
      const gl = canvas.getContext('webgl2')
      const defaultSize = { width: 512, height: 512 }
      const defaultBounds = [56 / defaultSize.width, 0.125, 1 - 56 / defaultSize.width, 0.875]
      const bitmaps = []

      function bitmap(rgbAt, opaque = () => true, { width, height } = defaultSize) {
        const surface = new OffscreenCanvas(width, height)
        const ctx = surface.getContext('2d')
        const image = ctx.createImageData(width, height)
        for (let y = 0; y < height; y++) {
          for (let x = 0; x < width; x++)
            image.data.set([...rgbAt(x, y), opaque(x, y) ? 255 : 0], 4 * (y * width + x))
        }
        ctx.putImageData(image, 0, 0)
        const imageBitmap = surface.transferToImageBitmap()
        bitmaps.push(imageBitmap)
        return imageBitmap
      }

      function testFrame({ rgbAt, isSkin, size = defaultSize, bounds = defaultBounds }) {
        const { width, height } = size
        const source = bitmap(rgbAt, undefined, size)
        const mask = bitmap(() => [0, 0, 0], isSkin, size)
        const video = { videoWidth: width, videoHeight: height }
        const drawFrame = prepare({ mask, bounds }, source)
        return {
          draw({ strength = 1, image = source } = {}) {
            drawFrame(video, { smoothing: strength }, { image, skinGain: 1 })
            const pixels = new Uint8Array(4 * width * height)
            gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels)
            if (gl.getError() !== gl.NO_ERROR)
              throw new Error('无法读取磨皮像素')
            const rgbAt = (x, y) => {
              const offset = 4 * ((height - 1 - y) * width + x)
              return [pixels[offset], pixels[offset + 1], pixels[offset + 2]]
            }
            return { rgbAt, sample: points => points.map(([x, y]) => rgbAt(x, y)) }
          },
        }
      }

      const skin = [150, 125, 100]
      const spot = [215, 108, 77]
      const error = (actual, expected) => actual.reduce((value, channel, index) => value + Math.abs(channel - expected[index]), 0) / 3
      const maxChannelError = (actual, expected) => Math.max(...actual.map((channel, index) => Math.abs(channel - expected[index])))

      try {
        const blemishes = testFrame({ rgbAt(x, y) {
          if (x >= 252 && x < 260 && y >= 252 && y < 260)
            return spot
          const darkening = Math.round(38 * Math.exp(-((x - 192) ** 2 + (y - 256) ** 2) / 7))
          return skin.map(channel => channel - darkening)
        } })
        const points = [[256, 256], [192, 256]]
        const original = blemishes.draw({ strength: 0 }).sample(points)
        const smoothed = blemishes.draw().sample(points)
        const reduction = original.map((pixel, index) => error(pixel, skin) - error(smoothed[index], skin))

        const grains = [
          { x: 225, y: 232, amount: 20, radius: 0 },
          { x: 287, y: 232, amount: -14, radius: 0 },
          { x: 225, y: 279, amount: 16, radius: 1 },
          { x: 287, y: 279, amount: -14, radius: 1 },
          { x: 225, y: 255, amount: 9, radius: 0 },
          { x: 287, y: 255, amount: -9, radius: 0 },
          { x: 268, y: 248, amount: -24, radius: 4, sigma: 0.9 },
        ]
        const cleanHighlight = (x, y) => {
          const lighting = 19 + Math.round(63 * Math.exp(-(((x - 256) / 92) ** 2 + ((y - 256) / 49) ** 2)))
          return skin.map(channel => channel + lighting)
        }
        const highlights = testFrame({ rgbAt(x, y) {
          const grain = grains.find(spot => Math.max(Math.abs(x - spot.x), Math.abs(y - spot.y)) <= spot.radius)
          let amount = grain?.amount ?? 0
          if (grain?.sigma)
            amount = Math.round(amount * Math.exp(-((x - grain.x) ** 2 + (y - grain.y) ** 2) / (2 * grain.sigma ** 2)))
          return cleanHighlight(x, y).map(channel => channel + amount)
        } })
        const clearAreas = [[256, 256], [256, 236], [256, 276], [256, 296]]
        const highlightPoints = [...grains.map(({ x, y }) => [x, y]), ...clearAreas]
        const clean = highlights.draw({ image: bitmap(cleanHighlight), strength: 0 }).sample(highlightPoints)
        const noisy = highlights.draw({ strength: 0 }).sample(highlightPoints)
        const filtered = highlights.draw().sample(highlightPoints)
        const highlightGrainReduction = grains.map((_, i) => error(noisy[i], clean[i]) - error(filtered[i], clean[i]))
        const cleanHighlightChange = Math.max(...filtered.slice(grains.length).map((pixel, i) => error(pixel, clean[i + grains.length])))
        const subtleGrains = [4, 5]
        const defaultHighlight = highlights.draw({ strength: 0.5 }).sample(subtleGrains.map(i => highlightPoints[i]))
        const defaultGrainReduction = subtleGrains.map((i, index) => error(noisy[i], clean[i]) - error(defaultHighlight[index], clean[i]))

        const warmSkin = [245, 214, 187]
        const redClippedGrain = testFrame({ rgbAt: (x, y) => x === 256 && y === 256 ? [255, 234, 209] : warmSkin })
        const warmCenter = [[256, 256]]
        const [originalWarmGrain] = redClippedGrain.draw({ strength: 0 }).sample(warmCenter)
        const [filteredWarmGrain] = redClippedGrain.draw().sample(warmCenter)
        const warmGrainReduction = error(originalWarmGrain, warmSkin) - error(filteredWarmGrain, warmSkin)

        const boundary = 256
        const grainPoints = [[176, 256], [336, 256], [251, 312]]
        const boundaryPoints = [...grainPoints, [254, 312], [255, 312], [256, 312]]
        const baseColor = [222, 196, 170]
        const candidate = (x, y, exteriorShift = 0) => {
          const grain = grainPoints.some(([gx, gy]) => x === gx && y === gy)
          return baseColor.map(channel => channel - (grain ? 18 : 0) + (x >= boundary ? exteriorShift : 0))
        }
        const masked = testFrame({ rgbAt: candidate, isSkin: x => x < boundary })
        const originalBoundary = masked.draw({ strength: 0 }).sample(boundaryPoints)
        const smoothedBoundary = masked.draw().sample(boundaryPoints)
        const withShiftedExterior = masked.draw({ image: bitmap((x, y) => candidate(x, y, 16)) }).sample(boundaryPoints)

        const nearIsoluminantEdgeColors = [[180, 116, 107], [104, 136, 132]]
        const luma709 = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b
        if (Math.abs(luma709(nearIsoluminantEdgeColors[0]) - luma709(nearIsoluminantEdgeColors[1])) > 16)
          throw new Error('nearIsoluminantEdgeColors must remain near-isoluminant in Rec.709 luma')
        const edgeX = 257
        const edgeGrain = [edgeX - 5, 256]
        const chromaStep = testFrame({ rgbAt(x, y) {
          const grain = x === edgeGrain[0] && y === edgeGrain[1] ? 9 : 0
          return nearIsoluminantEdgeColors[Number(x >= edgeX)].map(channel => channel + grain)
        } })
        const [leftEdge, rightEdge, filteredEdgeGrain] = chromaStep.draw().sample([[edgeX - 1, 232], [edgeX, 232], edgeGrain])
        const edge = {
          shift: Math.max(maxChannelError(leftEdge, nearIsoluminantEdgeColors[0]), maxChannelError(rightEdge, nearIsoluminantEdgeColors[1])),
          grainReduction: 9 - error(filteredEdgeGrain, nearIsoluminantEdgeColors[0]),
        }

        const oddSize = { width: 129, height: 95 }
        const { width, height } = oddSize
        const left = 49
        const top = 25
        const sparseGrainPoints = [[left, top], [width - 1, height - 1]]
        const isSparseSkin = (x, y) => {
          const upperPatch = x >= left && x < left + 7 && y >= top && y < top + 13
          const cornerPatch = x >= width - 7 && y >= height - 9
          const gap = x === left + 2 && y === top + 3
          return (upperPatch && !gap) || cornerPatch
        }
        const sparseInput = (x, y, shiftExterior = false) => {
          if (isSparseSkin(x, y)) {
            const grain = sparseGrainPoints.some(([gx, gy]) => x === gx && y === gy) ? 14 : 0
            return skin.map(channel => channel - grain)
          }
          return shiftExterior ? [34 + y, 51 + x, 198 - y] : [201 - y, 57 + x, 77 + (x + y) % 96]
        }
        const sparseScene = { size: oddSize, bounds: [left / width, top / height, 1, 1], rgbAt: sparseInput, isSkin: isSparseSkin }
        const sparseFrame = testFrame(sparseScene)
        const sparseFiltered = sparseFrame.draw()
        const shiftedExterior = (x, y) => sparseInput(x, y, true)
        const sparseShifted = sparseFrame.draw({ image: bitmap(shiftedExterior, undefined, oddSize) })

        testFrame({
          size: oddSize,
          bounds: [0, 0, 72 / width, 45 / height],
          rgbAt: (x, y) => [52 + x, 51 + y, 215 - x],
          isSkin: (x, y) => x < 72 && y < 45,
        }).draw()
        const sparseAfterSwitch = testFrame(sparseScene).draw()
        const sparse = {
          outsideChange: 0,
          outsideInfluence: 0,
          roiHistoryChange: 0,
          grainReduction: sparseFiltered.sample(sparseGrainPoints).map(pixel => 14 - error(pixel, skin)),
        }
        for (let y = 0; y < height; y++) {
          for (let x = 0; x < width; x++) {
            const filtered = sparseFiltered.rgbAt(x, y)
            const shifted = sparseShifted.rgbAt(x, y)
            if (isSparseSkin(x, y)) {
              sparse.outsideInfluence = Math.max(sparse.outsideInfluence, maxChannelError(filtered, shifted))
            }
            else {
              const outsideError = maxChannelError(filtered, sparseInput(x, y))
              const shiftedError = maxChannelError(shifted, shiftedExterior(x, y))
              sparse.outsideChange = Math.max(sparse.outsideChange, outsideError, shiftedError)
            }
            sparse.roiHistoryChange = Math.max(sparse.roiHistoryChange, maxChannelError(filtered, sparseAfterSwitch.rgbAt(x, y)))
          }
        }

        return {
          blemishes: { chromaReduction: reduction[0], spotReduction: reduction[1] },
          highlights: { highlightGrainReduction, defaultGrainReduction, cleanHighlightChange, warmGrainReduction },
          boundary: { original: originalBoundary, smoothed: smoothedBoundary, withShiftedExterior },
          edge,
          sparse,
        }
      }
      finally {
        for (const image of bitmaps)
          image.close()
        renderer.dispose()
      }
    })
    console.log(JSON.stringify(report))
    const checks = [
      ['减弱等亮度色斑', report.blemishes.chromaReduction >= 4],
      ['减弱高对比暗斑', report.blemishes.spotReduction >= 5],
      ['减弱高光区单像素亮颗粒', report.highlights.highlightGrainReduction[0] >= 5],
      ['减弱高光区单像素暗颗粒', report.highlights.highlightGrainReduction[1] >= 4],
      ['减弱高光区小片亮暗颗粒', report.highlights.highlightGrainReduction.slice(2, 4).every(value => value >= 4)],
      ['默认强度减弱高光区低对比颗粒', report.highlights.defaultGrainReduction.every(value => value >= 2)],
      ['减弱柔边暗颗粒', report.highlights.highlightGrainReduction[6] >= 13],
      ['保留干净高光的渐变', report.highlights.cleanHighlightChange <= 2],
      ['减弱暖色高光中红色通道饱和的细颗粒', report.highlights.warmGrainReduction >= 6],
      ['保留遮罩内的近等亮度色彩边缘', report.edge.shift <= 10],
      ['减弱近等亮度色彩边缘附近的细颗粒', report.edge.grainReduction >= 3],
      ['减弱稀疏遮罩和奇数尺寸末像素内的颗粒', report.sparse.grainReduction.every(value => value >= 3)],
      ['稀疏遮罩外的全部像素保留原始 RGB', report.sparse.outsideChange === 0],
      ['稀疏遮罩内的输出与遮罩外的 RGB 无关', report.sparse.outsideInfluence === 0],
      ['切换遮罩区域后当前帧的输出与上一帧无关', report.sparse.roiHistoryChange === 0],
    ]
    assert.deepEqual(checks.filter(([, passed]) => !passed).map(([description]) => description), [])
    const { original, smoothed, withShiftedExterior } = report.boundary
    assert.deepEqual(original[0], original[1], '遮罩内外应使用同一测试颗粒')
    assert(smoothed[0][0] > original[0][0] && smoothed[2][0] > original[2][0], '遮罩内部和边缘附近的颗粒应被减弱')
    assert.deepEqual(smoothed[1], original[1], '遮罩外相同的颗粒应保留原始 RGB')
    assert.deepEqual(smoothed[5], original[5], '遮罩外的相邻像素应保留原始 RGB')
    assert.deepEqual(smoothed.slice(2, 5), withShiftedExterior.slice(2, 5), '改变遮罩外的色彩不应影响遮罩内的输出')
  }
  finally {
    await browser.close()
  }
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
