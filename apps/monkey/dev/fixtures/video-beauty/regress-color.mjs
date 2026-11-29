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
      const displayLumaOf = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b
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

      function skinChromaWeightRef(rgb) {
        const y = displayLumaOf(rgb)
        const cb = (rgb[2] - y) / 1.8556
        const cr = (rgb[0] - y) / 1.5748
        const along = (cr - cb) * (255 * 0.7071067811865476)
        const across = (cr + cb) * (255 * 0.7071067811865476)
        const radius = Math.hypot((along - 27) / 26, (across - 4) / 20)
        return 1 - smoothstep(0, 1, radius)
      }

      function applySkinWhiteningRef(displaySrgb, source, amount) {
        const c = displaySrgb.map(clamp01)
        const y = displayLumaOf(c)
        const span = Math.max(...source) - Math.min(...source)
        const redBias = (source[0] - source[1]) - (source[1] - source[2])
        const brightSkin = smoothstep(0.09, 0.14, span) * smoothstep(0.005, 0.015, redBias)
          * smoothstep(0, 0.04, source[0] - source[1])
        const brightReference = smoothstep(0.76, 0.83, source[1]) * (1 - Math.max(brightSkin, smoothstep(0.19, 0.26, span)))
        const protection = smoothstep(0.03, 0.11, span) * (1 - smoothstep(0.42, 0.62, span)) * (1 - brightReference)
        const sourceLuma = displayLumaOf(source)
        const shadowWeight = smoothstep(0.07, 0.43, sourceLuma)
        const warmMidtone = smoothstep(0.20, 0.30, span) * (1 - smoothstep(0.53, 0.66, sourceLuma))
        const gain = 0.22 + 0.14 * amount ** 2 * smoothstep(0.22, 0.48, y)
        const requestedLift = amount * skinChromaWeightRef(source) * protection * shadowWeight * (1 - 0.45 * warmMidtone) * gain * y * (1 - y)
        const headroom = 1 - Math.max(...c)
        const lift = Math.min(requestedLift * headroom / (headroom + 0.12), Math.max(0, headroom - 1 / 255))
        return c.map(channel => channel + lift)
      }

      function previousWhiteningRef(rgb8) {
        const rgb = rgb8.map(channel => channel / 255)
        const y = displayLumaOf(rgb)
        const headroom = 1 - Math.max(...rgb)
        const lift = skinChromaWeightRef(rgb) * smoothstep(0.07, 0.43, y) * 0.22 * y * (1 - y) * headroom / (headroom + 0.12)
        return rgb.map(channel => Math.round(255 * (channel + lift)))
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

        const source = [r8, g8, b8].map(channel => matchMac709
          ? linearChannelToSrgb(safePow(channel / 255, 1.961))
          : channel / 255)
        const rgb = values.skinWhitening > 0
          ? applySkinWhiteningRef([r, g, b], source, clamp01(values.skinWhitening / 100))
          : [r, g, b]
        return rgb.map(channel => Math.round(clamp01(channel) * 255))
      }

      const surface = document.createElement('canvas')
      const gl = surface.getContext('webgl2', { alpha: false, antialias: false, depth: false })
      const liveFbos = new Set()
      let failNextFbo = false
      let fboAttempts = 0
      const origCreateFbo = gl.createFramebuffer.bind(gl)
      const origDeleteFbo = gl.deleteFramebuffer.bind(gl)
      const liveRgba8Textures = new Map()
      const origTexStorage = gl.texStorage2D.bind(gl)
      const origDeleteTexture = gl.deleteTexture.bind(gl)
      gl.createFramebuffer = () => {
        fboAttempts++
        if (failNextFbo) {
          failNextFbo = false
          return null
        }
        const fbo = origCreateFbo()
        if (fbo)
          liveFbos.add(fbo)
        return fbo
      }
      gl.deleteFramebuffer = (fbo) => {
        liveFbos.delete(fbo)
        return origDeleteFbo(fbo)
      }
      gl.texStorage2D = (target, levels, format, width, height) => {
        if (format === gl.RGBA8)
          liveRgba8Textures.set(gl.getParameter(gl.TEXTURE_BINDING_2D), [width, height])
        origTexStorage(target, levels, format, width, height)
      }
      gl.deleteTexture = (texture) => {
        liveRgba8Textures.delete(texture)
        origDeleteTexture(texture)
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
        const skinTones = {
          paleSkin: [235, 200, 180],
          eastAsianSkin: [205, 160, 130],
          sallowSkin: [195, 155, 110],
          warmIndoorSkin: [215, 165, 120],
          tannedSkin: [165, 120, 88],
          deepSkin: [95, 62, 45],
          shadowedSkin: [135, 98, 78],
          coolLitSkin: [192, 162, 150],
          rosyCheek: [215, 155, 145],
          nearGamutHighlight: [251, 192, 164],
        }
        const protectedColors = {
          black: [0, 0, 0],
          white: [255, 255, 255],
          darkHair: [22, 18, 20],
          red: [230, 40, 30],
          demoRed: [204, 0, 2],
          green: [35, 210, 50],
          blue: [40, 70, 235],
          coolBg: [70, 140, 230],
          cyan: [40, 185, 195],
          yellow: [235, 215, 40],
          purple: [145, 75, 185],
          redLips: [190, 85, 85],
          coralLips: [210, 95, 85],
          brightOrange: [230, 115, 25],
          warmWhiteShirt: [245, 240, 225],
          blondeHair: [210, 180, 115],
          brick: [185, 100, 67],
        }
        const namedPatches = Object.entries({
          ...skinTones,
          ...protectedColors,
          brownHair: [55, 38, 28],
          faintWarmGray: [130, 116, 112],
          brightPatch: [240, 232, 215],
          warmWood: [160, 120, 85],
          darkShadow: [24, 18, 30],
        })
        const skinRampHeight = 16
        const rampHeight = 64
        const patchesPerRow = 16
        const patchWidth = width / patchesPerRow
        const patchHeight = 32
        const patchIndex = Object.fromEntries(namedPatches.map(([name], index) => [name, index]))
        const samplePatch = (output, name) => {
          const index = patchIndex[name]
          return output.rgbAt(
            (index % patchesPerRow + 0.5) * patchWidth,
            rampHeight + (Math.floor(index / patchesPerRow) + 0.5) * patchHeight,
          )
        }

        const { bmp: chart, referenceData } = makeBitmap(width, height, (x, y) => {
          if (y < skinRampHeight)
            return [x, Math.max(0, x - 62), Math.max(0, x - 90)]
          if (y < rampHeight)
            return [x, x, x]
          const row = Math.floor((y - rampHeight) / patchHeight)
          return namedPatches[row * patchesPerRow + Math.floor(x / patchWidth)][1]
        })

        function measureOutput(output, refData, values, matchMac709 = false) {
          let maxError = 0
          let maxDelta = 0
          for (let y = 0; y < height; y++) {
            for (let x = 0; x < width; x++) {
              const refOffset = 4 * (y * width + x)
              const r0 = refData[refOffset]
              const g0 = refData[refOffset + 1]
              const b0 = refData[refOffset + 2]
              const expected = applyReferenceGrade(r0, g0, b0, values, matchMac709)
              const actual = output.rgbAt(x, y)
              for (let c = 0; c < 3; c++) {
                maxError = Math.max(maxError, Math.abs(actual[c] - expected[c]))
                maxDelta = Math.max(maxDelta, Math.abs(actual[c] - [r0, g0, b0][c]))
              }
            }
          }
          return { maxError, maxDelta }
        }

        const pointCases = [
          ['neutral', DEFAULT_COLOR_GRADING],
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
          ['skinWhiteningTiny', { ...DEFAULT_COLOR_GRADING, skinWhitening: 0.01 }],
          ['skinWhitening1', { ...DEFAULT_COLOR_GRADING, skinWhitening: 1 }],
          ['skinWhitening25', { ...DEFAULT_COLOR_GRADING, skinWhitening: 25 }],
          ['skinWhitening50', { ...DEFAULT_COLOR_GRADING, skinWhitening: 50 }],
          ['skinWhitening80', { ...DEFAULT_COLOR_GRADING, skinWhitening: 80 }],
          ['skinWhitening100', { ...DEFAULT_COLOR_GRADING, skinWhitening: 100 }],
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
          }],
        ]

        const pointResults = {}
        for (const [name, values] of pointCases) {
          const grade = compileColorGrade(values)
          const output = renderAndRead({ source: chart, width, height, colorGrade: grade })
          let rampMonotonic = true
          let grayAxisNeutral = true
          let grayAxisExactIdentity = true
          let prevRampLuma = -1
          for (let x = 0; x < width; x++) {
            const pixel = output.rgbAt(x, 32)
            if (pixel[0] !== pixel[1] || pixel[1] !== pixel[2])
              grayAxisNeutral = false
            if (pixel.some(channel => channel !== x))
              grayAxisExactIdentity = false
            const luma = linearLumaOf(pixel.map(channel => srgbChannelToLinear(channel / 255)))
            if (luma + 1e-6 < prevRampLuma)
              rampMonotonic = false
            prevRampLuma = luma
          }
          const { maxError, maxDelta } = measureOutput(output, referenceData, values)
          const skinPatch = samplePatch(output, 'eastAsianSkin')
          pointResults[name] = {
            maxError,
            maxDelta,
            rampMonotonic,
            grayAxisNeutral,
            grayAxisExactIdentity,
            blackPixel: samplePatch(output, 'black'),
            whitePixel: samplePatch(output, 'white'),
            pivotGray118: output.rgbAt(118, 32),
            midGrayPixel: output.rgbAt(128, 32),
            midGrayLinearLuma: linearLumaOf(output.rgbAt(128, 32).map(channel => srgbChannelToLinear(channel / 255))),
            skinPatch,
            skinLinearLuma: linearLumaOf(skinPatch.map(channel => srgbChannelToLinear(channel / 255))),
            skinTones: Object.fromEntries(Object.keys(skinTones).map(tone => [tone, samplePatch(output, tone)])),
            skinHighlightRed: output.rgbAt(254, skinRampHeight / 2)[0],
            protectedColors: Object.fromEntries(Object.keys(protectedColors).map(color => [color, samplePatch(output, color)])),
            brownHair: samplePatch(output, 'brownHair'),
            faintWarmGrayLuma: displayLumaOf(samplePatch(output, 'faintWarmGray')),
            gray135Luma: displayLumaOf(output.rgbAt(135, 32)),
            warmWood: samplePatch(output, 'warmWood'),
            brightPatch: samplePatch(output, 'brightPatch'),
            brightGray240: output.rgbAt(240, 32),
            brightGray255: output.rgbAt(255, 32),
            liveFbos: liveFbos.size,
            rgba8Targets: [...liveRgba8Textures.values()],
          }
        }

        function lightRgb(rgb, gains) {
          return rgb.map((channel, i) => Math.round(255 * clamp01(linearChannelToSrgb(
            srgbChannelToLinear(channel / 255) * gains[i],
          ))))
        }

        const warmLight = [1.22, 1, 0.8]
        const coolLight = [0.77, 1, 1.3]
        const fullWhiteningGrade = compileColorGrade({ ...DEFAULT_COLOR_GRADING, skinWhitening: 100 })
        function makeLightingScene(light, referenceLight, alternateLight = referenceLight) {
          const { bmp } = makeBitmap(width, height, (x, y) => {
            if (x < 160) {
              if (!referenceLight)
                return x < 80 ? [97, 97, 97] : [255, 255, 255]
              return lightRgb(x < 80 ? [216, 216, 216] : [199, 199, 199], x < 80 ? referenceLight : alternateLight)
            }
            if (y < 32)
              return lightRgb(skinTones.eastAsianSkin, light)
            if (y < 64)
              return [135, 135, 135]
            return lightRgb(y < 96 ? protectedColors.demoRed : protectedColors.coolBg, light)
          })
          return { source: bmp, width, height }
        }

        const lightingFrames = {
          warm: makeLightingScene(warmLight, warmLight),
          afterWarmCut: makeLightingScene(warmLight),
          cool: makeLightingScene(coolLight, coolLight),
          afterCoolCut: makeLightingScene(coolLight),
          mixed: makeLightingScene(warmLight, warmLight, coolLight),
          strong: makeLightingScene(warmLight, [1.04, 1, 0.5]),
        }
        const lightingPositions = { skin: [200, 16], gray: [200, 48], red: [200, 80], sky: [200, 112], white: [40, 64], matteGray: [120, 64] }
        const baselineLighting = Object.fromEntries(Object.entries(lightingFrames).map(([name, frame]) => [
          name,
          renderAndRead({ ...frame, colorGrade: NEUTRAL_COLOR_GRADE }),
        ]))
        const lighting = Object.fromEntries(Object.entries(lightingFrames).map(([name, frame]) => {
          const after = renderAndRead({ ...frame, colorGrade: fullWhiteningGrade })
          const colors = Object.fromEntries(Object.entries(lightingPositions).map(([color, [x, y]]) => [color, {
            before: baselineLighting[name].rgbAt(x, y),
            after: after.rgbAt(x, y),
          }]))
          return [name, colors]
        }))

        const stripeMotion = {}
        for (const [name, stripe] of Object.entries({ warm: [221, 204, 177], cool: [193, 215, 232] })) {
          const stripeWidth = 240
          const stripeHeight = 160
          stripeMotion[name] = Array.from({ length: 20 }, (_, phase) => {
            const { bmp } = makeBitmap(stripeWidth, stripeHeight, (x) => {
              if (x >= stripeWidth / 2)
                return skinTones.coolLitSkin
              return x % 20 === phase ? stripe : [45, 45, 45]
            })
            return renderAndRead({
              source: bmp,
              width: stripeWidth,
              height: stripeHeight,
              colorGrade: fullWhiteningGrade,
            }).rgbAt(180, 80)
          })
        }

        const paleScene = makeBitmap(width, height, x => x < width / 2 ? [239, 218, 201] : [245, 240, 225])
        const paleFrame = { source: paleScene.bmp, width, height, colorGrade: fullWhiteningGrade }
        const paleOutput = renderAndRead(paleFrame)
        const brightSkin = paleOutput.rgbAt(64, 64)
        const brightShirt = paleOutput.rgbAt(192, 64)

        function renderCoolScene(withReferences) {
          const { bmp } = makeBitmap(width, height, (x, y) => {
            if (x >= width / 2)
              return y < height / 2 ? [113, 107, 93] : [138, 120, 101]
            if (!withReferences)
              return [45, 45, 45]
            return x < 118 ? [180, 210, 245] : [214, 208, 196]
          })
          const out = renderAndRead({ source: bmp, width, height, colorGrade: fullWhiteningGrade })
          return { skinGreen: out.rgbAt(192, 32)[1], woodGreen: out.rgbAt(192, 96)[1] }
        }
        const coolWithSpread = { lit: renderCoolScene(true), cut: renderCoolScene(false) }

        const failureValues = { ...DEFAULT_COLOR_GRADING, skinWhitening: 100, brightness: 20 }
        const failureFrame = { ...lightingFrames.warm, colorGrade: compileColorGrade(failureValues) }
        const [skinX, skinY] = lightingPositions.skin
        const sampleFailureScene = frame => renderAndRead(frame).rgbAt(skinX, skinY)
        const sampleFailureGray = frame => renderAndRead(frame).rgbAt(...lightingPositions.gray)
        const adaptiveBeforeFailure = sampleFailureScene(failureFrame)
        const whiteningOffFrame = { ...failureFrame, colorGrade: compileColorGrade({ ...failureValues, skinWhitening: 0 }) }
        const brightnessOnlyGray = sampleFailureGray(whiteningOffFrame)
        const brightnessOnlySkin = sampleFailureScene(whiteningOffFrame)
        const beforeFailureAttempts = fboAttempts
        failNextFbo = true
        const fallbackSkin = sampleFailureScene(failureFrame)
        const fallbackGray = sampleFailureGray(failureFrame)
        const fallbackAgain = sampleFailureScene(failureFrame)
        const fallbackFbos = liveFbos.size
        const attemptsDuringFailure = fboAttempts - beforeFailureAttempts
        sampleFailureScene(whiteningOffFrame)
        const afterRetry = sampleFailureScene(failureFrame)
        const attemptsAfterRetry = fboAttempts - beforeFailureAttempts
        const estimatorFailure = {
          brightnessOnlyGray,
          brightnessOnlySkin,
          fallbackSkin,
          fallbackGray,
          fallbackAgain,
          fallbackFbos,
          attemptsDuringFailure,
          attemptsAfterRetry,
          adaptiveBeforeFailure,
          afterRetry,
          expectedFallback: applyReferenceGrade(...lighting.warm.skin.before, failureValues),
        }

        const transitionSequence = [
          ['whiteningFirst', { ...DEFAULT_COLOR_GRADING, skinWhitening: 80 }],
          ['brightnessOnly', { ...DEFAULT_COLOR_GRADING, brightness: 20 }],
          ['neutralReset', DEFAULT_COLOR_GRADING],
          ['whiteningAgain', { ...DEFAULT_COLOR_GRADING, skinWhitening: 80 }],
        ]
        const transitions = {}
        for (const [step, values] of transitionSequence) {
          const out = renderAndRead({ source: chart, width, height, colorGrade: compileColorGrade(values) })
          transitions[step] = {
            ...measureOutput(out, referenceData, values),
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

        const rcasEdgeColumn = 64
        const isolatedPeakRow = 112
        function grayPixel(level) {
          return [level, level, level]
        }

        const { bmp: rcasImage } = makeBitmap(edgeSize, edgeSize, (x, y) => {
          const leftOfEdge = x < rcasEdgeColumn
          if (y < 32)
            return grayPixel(leftOfEdge ? 200 : 244)
          if (y < 64)
            return grayPixel(leftOfEdge ? 11 : 55)
          if (y < 96)
            return [leftOfEdge ? 100 : 140, 0, 255]
          if (x < 24)
            return grayPixel(0)
          if (x >= 104)
            return grayPixel(255)

          const isIsolatedPeak = x === rcasEdgeColumn && y === isolatedPeakRow
          return grayPixel(isIsolatedPeak ? 148 : 128)
        })
        const rcasOut = renderAndRead({
          source: rcasImage,
          width: edgeSize,
          height: edgeSize,
          colorGrade: compileColorGrade({ ...DEFAULT_COLOR_GRADING, sharpness: 100 }),
        })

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
        const macOverlayWhiteningValues = {
          ...DEFAULT_COLOR_GRADING,
          skinWhitening: 80,
        }
        const macOverlayWhiteningOut = renderAndRead({
          source: nv12,
          width,
          height,
          colorGrade: compileColorGrade(macOverlayWhiteningValues),
          matchMacVideoOverlay: true,
        })
        const macOverlayWhiteningOnlyMaxError = measureOutput(
          macOverlayWhiteningOut,
          macReferenceData,
          macOverlayWhiteningValues,
          true,
        ).maxError

        /** Limited-range Rec.709 patches with a warm reference near the display brightness threshold. */
        const parityBytes = new Uint8Array(lumaSize * 1.5)
        for (let y = 0; y < height; y++) {
          const row = y * width
          parityBytes.fill(179, row, row + width / 2)
          parityBytes.fill(151, row + width / 2, row + width)
        }
        for (let offset = 0; offset < lumaSize / 2; offset += 2) {
          const isReference = offset % width < width / 2
          parityBytes[lumaSize + offset] = isReference ? 113 : 119
          parityBytes[lumaSize + offset + 1] = isReference ? 140 : 142
        }
        const parityNv12 = new VideoFrame(parityBytes, { format: 'NV12', codedWidth: width, codedHeight: height, timestamp: 0, colorSpace: rec709 })
        closeables.push(parityNv12)
        const paritySrgb = makeBitmap(width, height, x => x < width / 2 ? [216, 195, 170] : [190, 162, 150])
        const parityWithoutReference = makeBitmap(width, height, x => x < width / 2 ? [45, 45, 45] : [190, 162, 150])
        function sampleParity(source, matchMacVideoOverlay) {
          const frame = { source, width, height, matchMacVideoOverlay }
          const input = renderAndRead({ ...frame, colorGrade: NEUTRAL_COLOR_GRADE })
          const output = renderAndRead({ ...frame, colorGrade: fullWhiteningGrade })
          return {
            reference: input.rgbAt(64, 64),
            skin: input.rgbAt(192, 64),
            whitened: output.rgbAt(192, 64),
          }
        }
        const transferParity = {
          srgb: sampleParity(paritySrgb.bmp, false),
          overlay: sampleParity(parityNv12, true),
          withoutReference: sampleParity(parityWithoutReference.bmp, false),
        }

        const macOverlayValues = {
          ...DEFAULT_COLOR_GRADING,
          brightness: 25,
          contrast: 30,
          highlights: -40,
          shadows: 45,
          colorTemp: 35,
          hue: -30,
          saturation: 50,
          skinWhitening: 60,
        }
        const macOverlayOut = renderAndRead({
          source: nv12,
          width,
          height,
          colorGrade: compileColorGrade(macOverlayValues),
          matchMacVideoOverlay: true,
        })
        const macOverlayMaxError = measureOutput(
          macOverlayOut,
          macReferenceData,
          macOverlayValues,
          true,
        ).maxError

        const combinedGrade = compileColorGrade({
          ...DEFAULT_COLOR_GRADING,
          brightness: 15,
          contrast: 20,
          saturation: 25,
          skinWhitening: 60,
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
        const guidedRgba8Targets = [...liveRgba8Textures.values()]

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

        const flatSkin = makeBitmap(width, height, () => [190, 162, 150])
        const flatSkinFrame = { source: flatSkin.bmp, width, height, colorGrade: fullWhiteningGrade }
        const flatSkinOutputs = [
          renderAndRead(flatSkinFrame),
          renderAndRead({ ...flatSkinFrame, beauty: { kind: 'guided', strength: 1 } }),
          renderAndRead({
            ...flatSkinFrame,
            beauty: {
              kind: 'gan',
              strength: 1,
              residual: {
                roi: [faceRegion.x, faceRegion.y, faceRegion.width],
                rgbDeltas: new Float32Array(ganPixels.length),
                size: ganSize,
              },
            },
          }),
        ]
        const whiteningWithBeauty = flatSkinOutputs.map(output => ({
          inside: output.rgbAt(128, 55),
          outside: output.rgbAt(200, 110),
        }))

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
        const afterTrimRgba8Textures = liveRgba8Textures.size

        renderAndRead({ source: chart, width, height, colorGrade: fullWhiteningGrade })
        const beforeRestoreFbos = liveFbos.size

        renderer.restore()
        const afterRestoreFbos = liveFbos.size
        const afterRestoreRgba8Textures = liveRgba8Textures.size
        const afterRestoreOut = renderAndRead({
          source: chart,
          width,
          height,
          colorGrade: NEUTRAL_COLOR_GRADE,
        })
        const restoreError = measureOutput(afterRestoreOut, referenceData, DEFAULT_COLOR_GRADING).maxError
        const restoreWhiteningValues = { ...DEFAULT_COLOR_GRADING, skinWhitening: 80 }
        const afterRestoreWhiteningOut = renderAndRead({
          source: chart,
          width,
          height,
          colorGrade: compileColorGrade(restoreWhiteningValues),
        })
        const restoreWhiteningError = measureOutput(afterRestoreWhiteningOut, referenceData, restoreWhiteningValues).maxError

        renderer.dispose()
        renderer.dispose()

        return {
          pointResults,
          transitions,
          lighting,
          stripeMotion,
          brightSkin,
          brightShirt,
          coolWithSpread,
          whiteningWithBeauty,
          estimatorFailure,
          transferParity,
          previousWhitening: Object.fromEntries(Object.entries(skinTones).map(([name, rgb]) => [name, previousWhiteningRef(rgb)])),
          macOverlayWhiteningOnlyMaxError,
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
            rcas: {
              highlightEdge: [rcasOut.rgbAt(rcasEdgeColumn - 1, 16)[0], rcasOut.rgbAt(rcasEdgeColumn, 16)[0]],
              shadowEdge: [rcasOut.rgbAt(rcasEdgeColumn - 1, 48)[0], rcasOut.rgbAt(rcasEdgeColumn, 48)[0]],
              saturatedEdge: [rcasOut.rgbAt(rcasEdgeColumn - 1, 80), rcasOut.rgbAt(rcasEdgeColumn, 80)],
              flatEndpoints: [rcasOut.rgbAt(0, isolatedPeakRow), rcasOut.rgbAt(edgeSize - 1, isolatedPeakRow)],
              isolatedPeak: rcasOut.rgbAt(rcasEdgeColumn, isolatedPeakRow),
            },
          },
          combined: {
            guided: { ...compareRegions(baselineCombined, guidedCombined), liveFbos: guidedCombinedFbos, rgba8Targets: guidedRgba8Targets },
            gan: {
              ...compareRegions(baselineCombined, ganCombined),
              liveFbos: ganCombinedFbos,
              centerRedDelta: ganCenterAfter[0] - ganCenterBase[0],
              centerGreenDelta: ganCenterAfter[1] - ganCenterBase[1],
            },
            afterTrimFbos,
            afterTrimRgba8Textures,
            beforeRestoreFbos,
            afterRestoreFbos,
            afterRestoreRgba8Textures,
            restoreError,
            restoreWhiteningError,
            afterDisposeFbos: liveFbos.size,
            afterDisposeRgba8Textures: liveRgba8Textures.size,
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
    assert(report.pointResults.skinWhiteningTiny.maxDelta <= 1, `极小美白强度 0.01 应平滑贴近原图 (maxDelta=${report.pointResults.skinWhiteningTiny.maxDelta})`)
    assert(report.pointResults.skinWhitening1.maxDelta <= 1, `美白强度 1 应平滑贴近原图且无阶跃跳变 (maxDelta=${report.pointResults.skinWhitening1.maxDelta})`)

    for (const [name, metrics] of Object.entries(report.pointResults)) {
      assert(metrics.maxError <= 1, `调色阶段 ${name} 与参考数学偏差超过 1 个色阶 (${metrics.maxError})`)
      const whitening = name.startsWith('skinWhitening') || name === 'combined'
      assert.equal(metrics.liveFbos, Number(whitening), `点调色阶段 ${name} 仅在美白开启时使用 1 个 FBO`)
      assert.deepEqual(metrics.rgba8Targets, whitening ? [[1, 1]] : [], `点调色阶段 ${name} 的美白纹理尺寸必须是 1×1`)
      if (name !== 'neutral' && name !== 'skinWhiteningTiny' && name !== 'skinWhitening1')
        assert(metrics.maxDelta > 0, `调色阶段 ${name} 未产生可见色彩变化`)
    }

    const whiteningSweep = [
      'neutral',
      'skinWhitening1',
      'skinWhitening25',
      'skinWhitening50',
      'skinWhitening80',
      'skinWhitening100',
    ]
    for (const name of ['skinWhiteningTiny', ...whiteningSweep.slice(1)]) {
      const metrics = report.pointResults[name]
      assert.deepEqual(metrics.blackPixel, [0, 0, 0], `美白阶段 ${name} 不得抬升纯黑端点`)
      assert.deepEqual(metrics.whitePixel, [255, 255, 255], `美白阶段 ${name} 必须保持纯白端点`)
      assert(metrics.grayAxisNeutral, `美白阶段 ${name} 灰阶轴必须严格保持 R === G === B 无偏色`)
      assert(metrics.rampMonotonic, `美白阶段 ${name} 灰阶输出必须保持单调递增`)
    }

    const { neutral, skinWhitening100: fullWhitening } = report.pointResults
    const deepSkinLift = fullWhitening.skinTones.deepSkin[1] - neutral.skinTones.deepSkin[1]
    assert(deepSkinLift <= 6, `满档美白应保留深肤色暗部层次（绿通道提升 ${deepSkinLift} 个色阶）`)
    assert.equal(fullWhitening.skinHighlightRed, 254, '满档美白不得把接近白点的皮肤高光推至裁切')
    for (const tone of ['eastAsianSkin', 'shadowedSkin', 'coolLitSkin']) {
      const extraLift = fullWhitening.skinTones[tone][1] - report.previousWhitening[tone][1]
      assert(extraLift >= 3, `满档美白应比之前多提亮 ${tone} 至少 3 个色阶，实际增加 ${extraLift}`)
    }
    for (const [tone, start] of Object.entries(neutral.skinTones)) {
      for (let i = 1; i < whiteningSweep.length; i++) {
        const prev = report.pointResults[whiteningSweep[i - 1]].skinTones[tone]
        const next = report.pointResults[whiteningSweep[i]].skinTones[tone]
        for (let c = 0; c < 3; c++) {
          assert(
            next[c] >= prev[c],
            `肤色 ${tone} 在美白强度 ${whiteningSweep[i - 1]} -> ${whiteningSweep[i]} 通道 ${c} 必须单调提亮 (${prev[c]} -> ${next[c]})`,
          )
        }
        const lifts = next.map((channel, c) => channel - start[c])
        assert(
          Math.max(...lifts) - Math.min(...lifts) <= 1,
          `肤色 ${tone} 在美白强度 ${whiteningSweep[i]} 应保留原色度 (${start} -> ${next})`,
        )
      }
      const end = fullWhitening.skinTones[tone]
      assert(
        end.every((channel, i) => channel > start[i]),
        `肤色 ${tone} 在美白 100 时三通道应提亮 (${start} -> ${end})`,
      )
      assert(end.every(channel => channel < 255), `肤色 ${tone} 在美白 100 时不应硬裁切至 255 (${end})`)
    }

    assert(fullWhitening.grayAxisExactIdentity, '满档美白必须逐通道保留 0 到 255 的灰阶')
    for (const [name, original] of Object.entries(neutral.protectedColors))
      assert.deepEqual(fullWhitening.protectedColors[name], original, `满档美白必须保留色块 ${name} 的原始 RGB`)

    const brownHairDelta = Math.max(...fullWhitening.brownHair.map((channel, i) => Math.abs(channel - neutral.brownHair[i])))
    assert(brownHairDelta <= 1, `满档美白下棕发通道变化不得超过 1 个色阶 (${brownHairDelta})`)
    const woodLift = fullWhitening.warmWood.map((channel, i) => channel - neutral.warmWood[i])
    assert(Math.max(...woodLift) <= 8, `满档美白下暖木色的提亮不得超过 8 个色阶 (${woodLift})`)
    const tannedSkinLift = fullWhitening.skinTones.tannedSkin.map((channel, i) => channel - neutral.skinTones.tannedSkin[i])
    assert(Math.min(...tannedSkinLift) >= 6, `与暖木色重叠的棕色肌肤仍需可见提亮 (${tannedSkinLift})`)
    const brightSkinLift = report.brightSkin.map((channel, i) => channel - [239, 218, 201][i])
    assert(Math.min(...brightSkinLift) >= 2 && Math.max(...brightSkinLift) === Math.min(...brightSkinLift), `浅肤色应保留色度并可见提亮 (${brightSkinLift})`)
    assert(report.brightSkin[0] < 255, `浅肤色应保留高光余量 (${report.brightSkin})`)
    assert.deepEqual(report.brightShirt, [245, 240, 225], '浅暖白衣物应保留原色')
    assert(
      fullWhitening.faintWarmGrayLuma < fullWhitening.gray135Luma,
      `满档美白下浅暖灰的亮度必须低于中性灰 135 (${fullWhitening.faintWarmGrayLuma} vs ${fullWhitening.gray135Luma})`,
    )

    const orderedTones = [
      fullWhitening.protectedColors.darkHair,
      fullWhitening.skinTones.deepSkin,
      fullWhitening.skinTones.tannedSkin,
      fullWhitening.skinTones.sallowSkin,
      fullWhitening.skinTones.eastAsianSkin,
      fullWhitening.skinTones.paleSkin,
      fullWhitening.whitePixel,
    ]
    for (let i = 1; i < orderedTones.length; i++) {
      const prevSum = orderedTones[i - 1][0] + orderedTones[i - 1][1] + orderedTones[i - 1][2]
      const nextSum = orderedTones[i][0] + orderedTones[i][1] + orderedTones[i][2]
      assert(nextSum > prevSum, `满档美白下中间调色块必须保留明确亮度层次 (${orderedTones[i - 1]} vs ${orderedTones[i]})`)
    }

    for (const [step, metrics] of Object.entries(report.transitions)) {
      assert.equal(metrics.liveFbos, Number(step.startsWith('whitening')), `切换阶段 ${step} 仅在美白开启时保留 1 个 FBO`)
      if (step === 'neutralReset')
        assert.equal(metrics.maxError, 0, '从调色切回中性后必须保持 0 误差')
      else
        assert(metrics.maxError <= 1, `单渲染器切换阶段 ${step} 存在残留 uniform 或精度偏差 (${metrics.maxError})`)
    }

    const { warm, cool, afterWarmCut, afterCoolCut, mixed, strong } = report.lighting
    for (const [name, lit, cut] of [['暖光', warm, afterWarmCut], ['冷光', cool, afterCoolCut]]) {
      assert.deepEqual(lit.skin.before, cut.skin.before, `${name}场景切换前后的肤色输入必须一致`)
      const lifts = lit.skin.after.map((channel, i) => channel - lit.skin.before[i])
      assert.equal(Math.max(...lifts), Math.min(...lifts), `${name}自适应美白必须保留肤色色度`)
      assert(lit.skin.after[1] - cut.skin.after[1] >= 3, `${name}参考应为肤色增加至少 3 个色阶的提亮`)
    }
    assert.deepEqual(mixed.skin.after, afterWarmCut.skin.after, '暖冷参考混杂时应使用基础美白')
    assert.deepEqual(strong.skin.after, afterWarmCut.skin.after, '偏色过强时应使用基础美白')
    for (const [scene, patches] of Object.entries(report.lighting)) {
      for (const color of ['gray', 'red', 'sky', 'white', 'matteGray'])
        assert.deepEqual(patches[color].after, patches[color].before, `${scene} 场景应保留 ${color} 原色`)
    }

    for (const [name, phases] of Object.entries(report.stripeMotion)) {
      for (let channel = 0; channel < 3; channel++) {
        const levels = phases.map(rgb => rgb[channel])
        assert(Math.max(...levels) - Math.min(...levels) <= 1, `${name}细条纹移动时静止肤色不得闪烁 (${levels})`)
      }
    }

    const { lit, cut } = report.coolWithSpread
    assert(lit.skinGreen - cut.skinGreen >= 3, `主导冷光夹杂少量不同参考时，肤色仍应可见提亮 (${cut.skinGreen} -> ${lit.skinGreen})`)
    assert(lit.woodGreen - 120 <= 8, `自适应冷光下也应限制暖木色提亮 (${lit.woodGreen - 120})`)

    const [whiteningOnly, ...withBeauty] = report.whiteningWithBeauty
    assert(whiteningOnly.outside[1] > 162, '基础美白应提升测试肤色')
    for (const result of withBeauty) {
      for (const region of ['inside', 'outside']) {
        const error = Math.max(...result[region].map((level, i) => Math.abs(level - whiteningOnly[region][i])))
        assert(error <= 1, `叠加美颜时，遮罩 ${region} 的同一肤色仍应获得相同提亮 (${result[region]})`)
      }
    }

    const failure = report.estimatorFailure
    assert.deepEqual(failure.fallbackSkin, failure.expectedFallback, '估计器分配失败时应保留基础美白和曝光')
    assert(failure.fallbackSkin.every((level, i) => level > failure.brightnessOnlySkin[i]), '回退应保留可见的美白效果')
    assert.deepEqual(failure.fallbackGray, failure.brightnessOnlyGray, '回退时曝光应继续作用于灰阶')
    assert.deepEqual(failure.fallbackAgain, failure.fallbackSkin, '分配失败后的连续帧应继续使用基础美白')
    assert.equal(failure.fallbackFbos, 0, '分配失败不应留下帧缓冲')
    assert.equal(failure.attemptsDuringFailure, 1, '分配失败后的连续帧不应重试')
    assert.equal(failure.attemptsAfterRetry, 2, '重新开启美白时应重试一次')
    assert.deepEqual(failure.afterRetry, failure.adaptiveBeforeFailure, '重试成功后应恢复自适应效果')
    assert(failure.afterRetry[1] > failure.fallbackSkin[1], '恢复自适应后应重新响应暖光参考')

    const { srgb, overlay, withoutReference } = report.transferParity
    for (const patch of ['reference', 'skin', 'whitened']) {
      const error = Math.max(...srgb[patch].map((level, i) => Math.abs(level - overlay[patch][i])))
      assert(error <= 1, `sRGB 与模拟 macOS 叠加路径的 ${patch} 应一致 (${srgb[patch]} vs ${overlay[patch]})`)
    }
    assert.deepEqual(srgb.skin, withoutReference.skin, '光源参考测试应使用相同的肤色输入')
    assert(withoutReference.whitened[1] - srgb.whitened[1] >= 3, '两条路径都应对显示色彩处于阈值附近的暖光参考产生响应')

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
    assert(report.macOverlayWhiteningOnlyMaxError <= 1, `macOS 1.961 仅美白误差超过 1 个色阶 (${report.macOverlayWhiteningOnlyMaxError})`)
    assert(report.macOverlayMaxError <= 1, `macOS 1.961 融合线性调色与美白误差超过 1 个色阶 (${report.macOverlayMaxError})`)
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

    const { fastPath, fboPath, rcas } = report.sharpness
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

    assert(rcas.highlightEdge[0] < 200 && rcas.highlightEdge[1] > 244 && rcas.highlightEdge[1] < 255, `最大锐化应增强高光边缘并避免截断 (${rcas.highlightEdge})`)
    assert(rcas.shadowEdge[0] > 0 && rcas.shadowEdge[0] < 11 && rcas.shadowEdge[1] > 55, `最大锐化应增强暗部边缘并避免截断 (${rcas.shadowEdge})`)
    const [saturatedLeft, saturatedRight] = rcas.saturatedEdge
    assert(saturatedLeft[0] < 100 && saturatedRight[0] > 140, `邻域恒定的饱和通道不应阻止其他通道锐化 (${rcas.saturatedEdge})`)
    assert(rcas.saturatedEdge.every(([, green, blue]) => green === 0 && blue === 255), '锐化改变了恒定的饱和通道')
    assert.deepEqual(rcas.flatEndpoints, [[0, 0, 0], [255, 255, 255]], '锐化改变了边界的纯黑或纯白区域')
    assert(rcas.isolatedPeak.every(value => Math.abs(value - 160) <= 1), `最大锐化下的孤立亮点应按 RCAS 噪声权重减弱增益 (${rcas.isolatedPeak})`)

    const { guided, gan, restoreError, restoreWhiteningError } = report.combined
    assert.equal(guided.liveFbos, 4, '引导滤波美颜、锐化、美白共使用 2 个网格 FBO、1 个锐化 FBO 和 1 个光源估计 FBO')
    assert.deepEqual(guided.rgba8Targets, [[1, 1], [256, 128]], '美白与锐化叠加时只增加 1×1 美白纹理')
    assert(guided.maxInsideDelta > 0, '引导滤波美颜叠加调色与锐化后未在肤色区生效')
    assert.equal(guided.maxOutsideError, 0, '引导滤波美颜叠加调色与锐化影响了肤色遮罩外像素')

    assert.equal(gan.liveFbos, 2, '切换到 GAN 后应保留锐化和光源估计 FBO')
    assert(gan.maxInsideDelta > 0, 'GAN 残差叠加调色与锐化后未在肤色区生效')
    assert.equal(gan.maxOutsideError, 0, 'GAN 残差叠加调色与锐化影响了肤色遮罩外像素')
    assert(gan.centerRedDelta > 0 && gan.centerGreenDelta < 0, 'GAN 合成残差方向不符合预期')

    assert.equal(report.combined.beforeRestoreFbos, 1, 'restore 前必须已有美白 FBO，才能验证其释放')
    for (const step of ['afterTrim', 'afterRestore', 'afterDispose']) {
      assert.equal(report.combined[`${step}Fbos`], 0, `${step} 后应释放所有中间 FBO`)
      assert.equal(report.combined[`${step}Rgba8Textures`], 0, `${step} 后应释放所有 RGBA8 中间纹理`)
    }
    assert.equal(restoreError, 0, 'restore 后中性渲染应保持 0 误差')
    assert(restoreWhiteningError <= 1, `restore 后美白渲染误差超过 1 个色阶 (${restoreWhiteningError})`)
  }
  finally {
    await browser.close()
  }
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
