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
      const srgbChannelToLinear = (value) => {
        const safe = Math.max(0, value)
        return safe <= 0.04045 ? safe / 12.92 : safePow((safe + 0.055) / 1.055, 2.4)
      }
      const linearChannelToSrgb = (value) => {
        const safe = Math.max(0, value)
        return safe <= 0.0031308 ? 12.92 * safe : 1.055 * safePow(safe, 1 / 2.4) - 0.055
      }
      const LINEAR_LUMA_709 = [0.21263901, 0.71516868, 0.07219231]
      const linearLumaOf = rgb => LINEAR_LUMA_709[0] * rgb[0] + LINEAR_LUMA_709[1] * rgb[1] + LINEAR_LUMA_709[2] * rgb[2]
      const smoothstep = (edge0, edge1, value) => {
        const normalized = clamp01((value - edge0) / (edge1 - edge0))
        return normalized * normalized * (3 - 2 * normalized)
      }
      const CONTRAST_PIVOT_PERCEPTUAL = linearChannelToSrgb(0.18)
      const SHADOW_MASK_UPPER = 0.55
      const HIGHLIGHT_MASK_LOWER = 0.45

      const xyToXyz = (coordX, coordY) => [coordX / coordY, 1, (1 - coordX - coordY) / coordY]
      const xyToUv = (coordX, coordY) => {
        const denom = -2 * coordX + 12 * coordY + 3
        return [(4 * coordX) / denom, (6 * coordY) / denom]
      }
      const uvToXy = (coordU, coordV) => {
        const denom = 2 * coordU - 8 * coordV + 4
        return [(3 * coordU) / denom, (2 * coordV) / denom]
      }
      const multiplyMat3 = (left, right) => [
        left[0] * right[0] + left[1] * right[3] + left[2] * right[6],
        left[0] * right[1] + left[1] * right[4] + left[2] * right[7],
        left[0] * right[2] + left[1] * right[5] + left[2] * right[8],
        left[3] * right[0] + left[4] * right[3] + left[5] * right[6],
        left[3] * right[1] + left[4] * right[4] + left[5] * right[7],
        left[3] * right[2] + left[4] * right[5] + left[5] * right[8],
        left[6] * right[0] + left[7] * right[3] + left[8] * right[6],
        left[6] * right[1] + left[7] * right[4] + left[8] * right[7],
        left[6] * right[2] + left[7] * right[5] + left[8] * right[8],
      ]
      const multiplyMat3Vec3 = (matrix, vector) => [
        matrix[0] * vector[0] + matrix[1] * vector[1] + matrix[2] * vector[2],
        matrix[3] * vector[0] + matrix[4] * vector[1] + matrix[5] * vector[2],
        matrix[6] * vector[0] + matrix[7] * vector[1] + matrix[8] * vector[2],
      ]
      const invertMat3 = (matrix) => {
        const [m00, m01, m02, m10, m11, m12, m20, m21, m22] = matrix
        const c00 = m11 * m22 - m12 * m21
        const c01 = -(m10 * m22 - m12 * m20)
        const c02 = m10 * m21 - m11 * m20
        const c10 = -(m01 * m22 - m02 * m21)
        const c11 = m00 * m22 - m02 * m20
        const c12 = -(m00 * m21 - m01 * m20)
        const c20 = m01 * m12 - m02 * m11
        const c21 = -(m00 * m12 - m02 * m10)
        const c22 = m00 * m11 - m01 * m10
        const det = m00 * c00 + m01 * c01 + m02 * c02
        return [c00, c10, c20, c01, c11, c21, c02, c12, c22].map(val => val / det)
      }
      const samplePlanckian = (kelvin) => {
        const kelvinSq = kelvin * kelvin
        const numU = 0.860117757 + 1.54118254e-4 * kelvin + 1.28641212e-7 * kelvinSq
        const denU = 1 + 8.42420235e-4 * kelvin + 7.08145163e-7 * kelvinSq
        const numV = 0.317398726 + 4.22806245e-5 * kelvin + 4.20481691e-8 * kelvinSq
        const denV = 1 - 2.89741816e-5 * kelvin + 1.61456053e-7 * kelvinSq
        const coordU = numU / denU
        const coordV = numV / denV
        const derivU = ((1.54118254e-4 + 2 * 1.28641212e-7 * kelvin) * denU - numU * (8.42420235e-4 + 2 * 7.08145163e-7 * kelvin)) / (denU * denU)
        const derivV = ((4.22806245e-5 + 2 * 4.20481691e-8 * kelvin) * denV - numV * (-2.89741816e-5 + 2 * 1.61456053e-7 * kelvin)) / (denV * denV)
        const length = Math.hypot(derivU, derivV)
        return { coordU, coordV, normalU: derivV / length, normalV: -derivU / length }
      }
      const refWhiteXyz = xyToXyz(0.3127, 0.329)
      const refPrimaries = [0.64 / 0.33, 0.3 / 0.6, 0.15 / 0.06, 1, 1, 1, 0.03 / 0.33, 0.1 / 0.6, 0.79 / 0.06]
      const refScales = multiplyMat3Vec3(invertMat3(refPrimaries), refWhiteXyz)
      const refRgbToXyz = [
        refPrimaries[0] * refScales[0],
        refPrimaries[1] * refScales[1],
        refPrimaries[2] * refScales[2],
        refPrimaries[3] * refScales[0],
        refPrimaries[4] * refScales[1],
        refPrimaries[5] * refScales[2],
        refPrimaries[6] * refScales[0],
        refPrimaries[7] * refScales[1],
        refPrimaries[8] * refScales[2],
      ]
      const refXyzToRgb = invertMat3(refRgbToXyz)
      const refBradford = [0.8951, 0.2664, -0.1614, -0.7502, 1.7135, 0.0367, 0.0389, -0.0685, 1.0296]
      const refRgbToLms = multiplyMat3(refBradford, refRgbToXyz)
      const refLmsToRgb = multiplyMat3(refXyzToRgb, invertMat3(refBradford))
      const refD65Lms = multiplyMat3Vec3(refBradford, refWhiteXyz)
      const [refD65U, refD65V] = xyToUv(0.3127, 0.329)
      let refAnchorKelvin = 6507
      for (let iter = 0; iter < 12; iter++) {
        const tangentDot = (tempKelvin) => {
          const sample = samplePlanckian(tempKelvin)
          return (sample.coordU - refD65U) * (-sample.normalV) + (sample.coordV - refD65V) * sample.normalU
        }
        const residual = tangentDot(refAnchorKelvin)
        const slope = (tangentDot(refAnchorKelvin + 1e-4) - tangentDot(refAnchorKelvin - 1e-4)) / 2e-4
        refAnchorKelvin -= residual / slope
      }
      const refAnchorSample = samplePlanckian(refAnchorKelvin)
      const refAnchorMired = 1_000_000 / refAnchorKelvin
      const refAnchorDuv = (refD65U - refAnchorSample.coordU) * refAnchorSample.normalU
        + (refD65V - refAnchorSample.coordV) * refAnchorSample.normalV

      function computeReferenceWhiteBalanceMatrix(colorTemp, hue) {
        const mired = refAnchorMired + (colorTemp / 100) * 80
        const kelvin = 1_000_000 / mired
        const duv = refAnchorDuv - (hue / 100) * 0.02
        const sample = samplePlanckian(kelvin)
        const [targetX, targetY] = uvToXy(sample.coordU + duv * sample.normalU, sample.coordV + duv * sample.normalV)
        const targetLms = multiplyMat3Vec3(refBradford, xyToXyz(targetX, targetY))
        const diag = [
          targetLms[0] / refD65Lms[0],
          0,
          0,
          0,
          targetLms[1] / refD65Lms[1],
          0,
          0,
          0,
          targetLms[2] / refD65Lms[2],
        ]
        return multiplyMat3(refLmsToRgb, multiplyMat3(diag, refRgbToLms))
      }

      function clampLinearShadowsRef(linearRgb) {
        const minChannel = Math.min(linearRgb[0], linearRgb[1], linearRgb[2])
        if (minChannel >= 0)
          return linearRgb
        const luma = linearLumaOf(linearRgb)
        if (luma <= 0)
          return [0, 0, 0]
        const scale = luma / (luma - minChannel)
        return linearRgb.map(channel => Math.max(0, luma + (channel - luma) * scale))
      }

      function protectLinearGamutRef(linearRgb) {
        const minChannel = Math.min(linearRgb[0], linearRgb[1], linearRgb[2])
        const maxChannel = Math.max(linearRgb[0], linearRgb[1], linearRgb[2])
        if (minChannel >= 0 && maxChannel <= 1)
          return linearRgb
        const luma = linearLumaOf(linearRgb)
        if (luma <= 0)
          return [0, 0, 0]
        if (luma >= 1)
          return [1, 1, 1]
        const shadowScale = minChannel < 0 ? luma / (luma - minChannel) : 1
        const highlightScale = maxChannel > 1 ? (1 - luma) / (maxChannel - luma) : 1
        const scale = Math.min(shadowScale, highlightScale)
        return linearRgb.map(channel => clamp01(luma + (channel - luma) * scale))
      }

      function applyContrastRef(linearRgb, slope) {
        const luma = linearLumaOf(linearRgb)
        if (luma <= 1e-6)
          return linearRgb.map(channel => channel / slope)
        if (luma >= 1) {
          const scale = (1 + (luma - 1) / slope) / luma
          return linearRgb.map(channel => channel * scale)
        }
        const perceptual = linearChannelToSrgb(luma)
        let outPerceptual
        if (perceptual < CONTRAST_PIVOT_PERCEPTUAL) {
          const normalized = perceptual / CONTRAST_PIVOT_PERCEPTUAL
          outPerceptual = CONTRAST_PIVOT_PERCEPTUAL * (normalized / (slope + (1 - slope) * normalized))
        }
        else {
          const inverted = (1 - perceptual) / (1 - CONTRAST_PIVOT_PERCEPTUAL)
          outPerceptual = 1 - (1 - CONTRAST_PIVOT_PERCEPTUAL) * (inverted / (slope + (1 - slope) * inverted))
        }
        const scale = srgbChannelToLinear(outPerceptual) / luma
        return linearRgb.map(channel => channel * scale)
      }

      function applyToneZonesRef(linearRgb, highlightsEv, shadowsEv) {
        const luma = Math.max(0, linearLumaOf(linearRgb))
        const perceptual = clamp01(linearChannelToSrgb(luma))
        const shadowWeight = 1 - smoothstep(0, SHADOW_MASK_UPPER, perceptual)
        const highlightWeight = smoothstep(HIGHLIGHT_MASK_LOWER, 1, perceptual)
        const scale = 2 ** (shadowsEv * shadowWeight + highlightsEv * highlightWeight)
        return linearRgb.map(channel => channel * scale)
      }

      function applyReferenceGrade(r8, g8, b8, values, matchMac709 = false) {
        let r = r8 / 255
        let g = g8 / 255
        let b = b8 / 255
        const hasWhiteBalance = values.colorTemp !== 0 || values.hue !== 0
        const hasLinearGrade = hasWhiteBalance
          || values.brightness !== 0
          || values.contrast !== 0
          || values.highlights !== 0
          || values.shadows !== 0
          || values.saturation !== 0
        const hasPointGrade = hasLinearGrade || values.skinWhitening > 0

        if (!hasPointGrade) {
          if (!matchMac709)
            return [r8, g8, b8]
          return [r, g, b].map(channel => Math.round(clamp01(linearChannelToSrgb(safePow(channel, 1.961))) * 255))
        }

        if (hasLinearGrade) {
          let linearRgb = matchMac709
            ? [safePow(r, 1.961), safePow(g, 1.961), safePow(b, 1.961)]
            : [srgbChannelToLinear(r), srgbChannelToLinear(g), srgbChannelToLinear(b)]

          if (hasWhiteBalance) {
            const wbMatrix = computeReferenceWhiteBalanceMatrix(values.colorTemp, values.hue)
            linearRgb = clampLinearShadowsRef(multiplyMat3Vec3(wbMatrix, linearRgb))
          }

          if (values.brightness !== 0) {
            const exposureScale = 2 ** ((values.brightness / 100) * 1.2)
            linearRgb = linearRgb.map(channel => channel * exposureScale)
          }

          if (values.contrast !== 0) {
            const contrastSlope = 2 ** (values.contrast / 100)
            linearRgb = applyContrastRef(linearRgb, contrastSlope)
          }

          if (values.highlights !== 0 || values.shadows !== 0) {
            const highlightsEv = (values.highlights / 100) * 1.0
            const shadowsEv = (values.shadows / 100) * 1.8
            linearRgb = applyToneZonesRef(linearRgb, highlightsEv, shadowsEv)
          }

          if (values.saturation !== 0) {
            const saturation = 1 + values.saturation / 100
            const luma = linearLumaOf(linearRgb)
            linearRgb = linearRgb.map(channel => luma + (channel - luma) * saturation)
          }

          const protectedLinear = protectLinearGamutRef(linearRgb)
          r = linearChannelToSrgb(protectedLinear[0])
          g = linearChannelToSrgb(protectedLinear[1])
          b = linearChannelToSrgb(protectedLinear[2])
        }
        else if (matchMac709) {
          r = linearChannelToSrgb(safePow(r, 1.961))
          g = linearChannelToSrgb(safePow(g, 1.961))
          b = linearChannelToSrgb(safePow(b, 1.961))
        }

        if (values.skinWhitening > 0) {
          const intensity = values.skinWhitening / 100
          const midtoneGamma = Math.max(0.8, 1 - intensity * 0.15 * (values.skinRange / 100))
          const midtoneGain = 1 + intensity * 0.05
          r = Math.max(0, midtoneGain * safePow(r, midtoneGamma))
          g = Math.max(0, midtoneGain * safePow(g, midtoneGamma))
          b = Math.max(0, midtoneGain * safePow(b, midtoneGamma))
          r = Math.max(0, r * (1 + intensity * 0.005))
          g = Math.max(0, g * (1 - intensity * 0.008))
          b = Math.max(0, b * (1 + intensity * 0.003))
          if (Math.max(r, g, b) > 1) {
            const protectedLinear = protectLinearGamutRef([
              srgbChannelToLinear(r),
              srgbChannelToLinear(g),
              srgbChannelToLinear(b),
            ])
            r = linearChannelToSrgb(protectedLinear[0])
            g = linearChannelToSrgb(protectedLinear[1])
            b = linearChannelToSrgb(protectedLinear[2])
          }
        }

        return [Math.round(clamp01(r) * 255), Math.round(clamp01(g) * 255), Math.round(clamp01(b) * 255)]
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
          ['shadowsHighlightsCombo', { ...DEFAULT_COLOR_GRADING, shadows: 100, highlights: -100 }],
          ['colorTempPos', { ...DEFAULT_COLOR_GRADING, colorTemp: 70 }],
          ['colorTempNeg', { ...DEFAULT_COLOR_GRADING, colorTemp: -70 }],
          ['huePos', { ...DEFAULT_COLOR_GRADING, hue: 70 }],
          ['hueNeg', { ...DEFAULT_COLOR_GRADING, hue: -70 }],
          ['whiteBalanceCombined', { ...DEFAULT_COLOR_GRADING, colorTemp: 55, hue: -45 }],
          ['wbHighlightRecovery', { ...DEFAULT_COLOR_GRADING, colorTemp: 70, highlights: -80 }],
          ['saturationPos', { ...DEFAULT_COLOR_GRADING, saturation: 80 }],
          ['saturationNeg', { ...DEFAULT_COLOR_GRADING, saturation: -80 }],
          ['saturationMono', { ...DEFAULT_COLOR_GRADING, saturation: -100 }],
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
          let rampMonotonic = true
          let prevRampLuma = -1
          for (let x = 0; x < width; x++) {
            const pixel = output.rgbAt(x, 32)
            const luma = linearLumaOf(pixel.map(channel => srgbChannelToLinear(channel / 255)))
            if (luma + 1e-6 < prevRampLuma)
              rampMonotonic = false
            prevRampLuma = luma
          }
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
            rampMonotonic,
            blackPixel: output.rgbAt(8, 96),
            whitePixel: output.rgbAt(40, 96),
            pivotGray118: output.rgbAt(118, 32),
            midGrayPixel: output.rgbAt(128, 32),
            midGrayLinearLuma: linearLumaOf(output.rgbAt(128, 32).map(channel => srgbChannelToLinear(channel / 255))),
            skinPatch: output.rgbAt(168, 96),
            skinLinearLuma: linearLumaOf(output.rgbAt(168, 96).map(channel => srgbChannelToLinear(channel / 255))),
            brightPatch: output.rgbAt(232, 96),
            brightGray240: output.rgbAt(240, 32),
            brightGray255: output.rgbAt(255, 32),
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

        const macReferenceCanvas = new OffscreenCanvas(width, height).getContext('2d', { alpha: false, colorSpace: 'srgb' })
        macReferenceCanvas.drawImage(nv12, 0, 0, width, height)
        const macReferenceData = macReferenceCanvas.getImageData(0, 0, width, height).data
        const macOverlayValues = {
          ...DEFAULT_COLOR_GRADING,
          brightness: 25,
          contrast: 30,
          highlights: -40,
          shadows: 45,
          colorTemp: 35,
          hue: -30,
          saturation: 50,
        }
        const macOverlayOut = renderAndRead({
          source: nv12,
          width,
          height,
          colorGrade: compileColorGrade(macOverlayValues),
          matchMacVideoOverlay: true,
        })
        let macOverlayMaxError = 0
        for (let y = 0; y < height; y++) {
          for (let x = 0; x < width; x++) {
            const offset = 4 * (y * width + x)
            const expected = applyReferenceGrade(
              macReferenceData[offset],
              macReferenceData[offset + 1],
              macReferenceData[offset + 2],
              macOverlayValues,
              true,
            )
            const actual = macOverlayOut.rgbAt(x, y)
            for (let c = 0; c < 3; c++)
              macOverlayMaxError = Math.max(macOverlayMaxError, Math.abs(actual[c] - expected[c]))
          }
        }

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
          macOverlayMaxError,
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

    const neutralMidGrayLuma = report.pointResults.neutral.midGrayLinearLuma
    const neutralSkinLuma = report.pointResults.neutral.skinLinearLuma
    for (const name of [
      'brightnessPos',
      'brightnessNeg',
      'contrastPos',
      'contrastNeg',
      'highlightsPos',
      'highlightsNeg',
      'shadowsPos',
      'shadowsNeg',
      'shadowsHighlightsCombo',
      'colorTempPos',
      'colorTempNeg',
      'huePos',
      'hueNeg',
      'whiteBalanceCombined',
      'saturationPos',
      'saturationNeg',
      'saturationMono',
    ]) {
      const metrics = report.pointResults[name]
      assert.deepEqual(metrics.blackPixel, [0, 0, 0], `线性调色阶段 ${name} 不得抬升纯黑电平`)
      assert(metrics.rampMonotonic, `线性调色阶段 ${name} 灰阶输出必须保持单调递增`)
    }
    for (const name of [
      'contrastPos',
      'contrastNeg',
      'shadowsPos',
      'shadowsNeg',
      'colorTempPos',
      'colorTempNeg',
      'huePos',
      'hueNeg',
      'whiteBalanceCombined',
      'saturationPos',
      'saturationNeg',
      'saturationMono',
    ]) {
      assert.deepEqual(report.pointResults[name].whitePixel, [255, 255, 255], `线性调色阶段 ${name} 应保持纯白稳定`)
    }
    for (const name of ['contrastPos', 'contrastNeg']) {
      const pivotDiff = Math.abs(report.pointResults[name].pivotGray118[0] - 118)
      assert(pivotDiff <= 1, `对比度阶段 ${name} 应锚定 18% 中灰支点 (118 -> ${report.pointResults[name].pivotGray118[0]})`)
    }
    assert(
      report.pointResults.contrastPos.brightPatch[0] < 255 && report.pointResults.contrastPos.brightPatch[2] < 255,
      '正对比度 S 曲线不应将暖高光色块硬裁切至纯白',
    )
    for (const name of ['saturationPos', 'saturationNeg', 'saturationMono']) {
      const metrics = report.pointResults[name]
      assert.deepEqual(metrics.midGrayPixel, [128, 128, 128], `饱和度阶段 ${name} 不得偏离中性灰`)
      assert(
        Math.abs(metrics.skinLinearLuma - neutralSkinLuma) <= 0.01,
        `饱和度阶段 ${name} 应保持肤色线性亮度恒定 (${metrics.skinLinearLuma} vs ${neutralSkinLuma})`,
      )
    }
    assert.equal(
      report.pointResults.saturationMono.skinPatch[0],
      report.pointResults.saturationMono.skinPatch[1],
      '饱和度 -100 应输出纯灰度 (R === G)',
    )
    assert.equal(
      report.pointResults.saturationMono.skinPatch[1],
      report.pointResults.saturationMono.skinPatch[2],
      '饱和度 -100 应输出纯灰度 (G === B)',
    )
    assert(report.macOverlayMaxError <= 1, `macOS 1.961 融合线性调色误差超过 1 个色阶 (${report.macOverlayMaxError})`)
    for (const name of ['colorTempPos', 'colorTempNeg', 'huePos', 'hueNeg', 'whiteBalanceCombined']) {
      const metrics = report.pointResults[name]
      assert(
        Math.abs(metrics.midGrayLinearLuma - neutralMidGrayLuma) <= 0.01,
        `白平衡阶段 ${name} 中性灰线性亮度漂移过大 (${metrics.midGrayLinearLuma} vs ${neutralMidGrayLuma})`,
      )
    }
    assert(
      report.pointResults.wbHighlightRecovery.brightGray255[0] > report.pointResults.wbHighlightRecovery.brightGray240[0],
      '白平衡后保留高光余量时，降低高光应恢复 240 到 255 之间的红通道层次',
    )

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
