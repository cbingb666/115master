import { createRendererAdapter } from './regress-renderer.mjs'

const maskRegions = {
  skin: 'skin',
  nose: 'nose',
  l_eye: 'eyes',
  r_eye: 'eyes',
  l_brow: 'brows',
  r_brow: 'brows',
  mouth: 'lips',
  l_lip: 'lips',
  u_lip: 'lips',
  hair: 'hair',
  l_ear: 'ears',
  r_ear: 'ears',
  ear_r: 'earrings',
  eye_g: 'glasses',
  hat: 'hat',
  neck: 'neck',
  neck_l: 'necklace',
  cloth: 'clothes',
  occlusion: 'occlusion',
  injected_detail: 'injected',
}
const protectedRegions = new Set(['eyes', 'brows', 'lips', 'hair', 'ears', 'earrings', 'glasses', 'hat', 'neck', 'necklace', 'clothes', 'occlusion'])
const regions = [...new Set(['image', 'semanticSkin', 'protected', 'outsideInjected', 'skinOutsideInjected', 'reviewedSpots', 'reviewedPreserve', 'reviewedPores', ...Object.values(maskRegions)])]
const bit = label => 1 << regions.indexOf(label)
const skinBit = bit('skin')
const semanticBit = bit('semanticSkin')
const injectedBit = bit('injected')
const imageBit = bit('image')
const outsideBit = bit('outsideInjected')
const skinOutsideBit = bit('skinOutsideInjected')
const protectedBit = bit('protected')
const driftBits = skinBit | semanticBit | skinOutsideBit
const textureBits = driftBits | protectedBit | bit('reviewedPreserve') | bit('eyes') | bit('brows') | bit('lips')
const referenceBits = injectedBit | outsideBit | skinOutsideBit
const round = value => Number(value.toFixed(6))

async function bitmap(record) {
  const response = await fetch(`/${record.path}`)
  if (!response.ok)
    throw new Error(`Fixture unavailable (${response.status}): ${record.path}`)
  return createImageBitmap(await response.blob())
}

function canvas2d(width, height) {
  const canvas = new OffscreenCanvas(width, height)
  return canvas.getContext('2d', { willReadFrequently: true })
}

function prepareSegmentation() {
  const worker = new Worker('/analyzer.js')
  let sequence = 0
  let delegate
  worker.addEventListener('message', ({ data }) => {
    if (data.kind === 'delegate')
      delegate = data.delegate
  })
  return async (frame) => {
    const scale = Math.min(1, 480 / Math.max(frame.width, frame.height))
    const context = canvas2d(Math.max(1, Math.round(frame.width * scale)), Math.max(1, Math.round(frame.height * scale)))
    context.drawImage(frame, 0, 0, context.canvas.width, context.canvas.height)
    const image = context.canvas.transferToImageBitmap()
    const next = ++sequence
    const result = await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => finish(reject, new Error('MediaPipe timed out')), 30000)
      function finish(callback, value) {
        clearTimeout(timeout)
        worker.removeEventListener('message', onMessage)
        worker.removeEventListener('error', onError)
        callback(value)
      }
      function onMessage({ data }) {
        if (data.kind === 'error')
          finish(reject, new Error(data.message))
        else if (data.kind === 'mask' && data.sequence === next)
          finish(resolve, data)
      }
      function onError(event) {
        finish(reject, new Error(event.message || 'MediaPipe worker failed'))
      }
      worker.addEventListener('message', onMessage)
      worker.addEventListener('error', onError)
      worker.postMessage({ id: next, sequence: next, image, skin: true, debugSegmentation: false, playbackRate: 1, mediaTime: 0, reset: true, measurePerformance: false }, [image])
    })
    return { ...result, delegate }
  }
}

async function prepareRegions(width, height, masks, skin, rectangles) {
  const flags = new Uint32Array(width * height).fill(imageBit)
  const context = canvas2d(width, height)
  context.imageSmoothingEnabled = false
  for (const [name, record] of Object.entries(masks)) {
    const region = maskRegions[name]
    if (!region)
      continue
    const mask = await bitmap(record)
    context.clearRect(0, 0, width, height)
    context.drawImage(mask, 0, 0, width, height)
    mask.close()
    const pixels = context.getImageData(0, 0, width, height).data
    const mark = bit(region) | (protectedRegions.has(region) ? protectedBit : 0)
    for (let i = 0; i < flags.length; i++) {
      if (pixels[i * 4] >= 128 && pixels[i * 4 + 3] >= 128)
        flags[i] |= mark
    }
  }
  if (skin) {
    context.clearRect(0, 0, width, height)
    context.drawImage(skin.mask, 0, 0, width, height)
    const pixels = context.getImageData(0, 0, width, height).data
    for (let i = 0; i < flags.length; i++) {
      if (pixels[i * 4 + 3] >= 128)
        flags[i] |= semanticBit
    }
  }
  for (const [region, boxes] of Object.entries(rectangles)) {
    const mark = bit(region) | (region === 'reviewedPreserve' ? protectedBit : 0)
    for (const [left, top, right, bottom] of boxes) {
      for (let y = Math.max(0, Math.floor(top)); y < Math.min(height, Math.ceil(bottom)); y++) {
        for (let x = Math.max(0, Math.floor(left)); x < Math.min(width, Math.ceil(right)); x++)
          flags[y * width + x] |= mark
      }
    }
  }
  if (masks.injected_detail) {
    const insideSkin = masks.skin ? skinBit : semanticBit
    for (let i = 0; i < flags.length; i++) {
      if (!(flags[i] & injectedBit))
        flags[i] |= outsideBit | (flags[i] & insideSkin ? skinOutsideBit : 0)
    }
  }
  return flags
}

function luma(data, i) {
  return 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]
}

function highpass(data, i, pitch) {
  return Math.abs(luma(data, i) - (luma(data, i - pitch) + luma(data, i + pitch) + luma(data, i - 4) + luma(data, i + 4)) / 4)
}

function rgbError(a, b, offset) {
  return (Math.abs(a[offset] - b[offset]) + Math.abs(a[offset + 1] - b[offset + 1]) + Math.abs(a[offset + 2] - b[offset + 2])) / 3
}

function score(flags, before, after, { width, reference, cleanOutput, texture }) {
  const totals = regions.map(() => ({
    pixels: 0,
    changed: 0,
    different: 0,
    edit: 0,
    before: 0,
    after: 0,
    pairedAfter: 0,
    cleanEdit: 0,
    texturePixels: 0,
    highpassBefore: 0,
    highpassAfter: 0,
    lumaDrift: 0,
    redGreenDrift: 0,
    blueGreenDrift: 0,
  }))
  const pitch = 4 * width
  for (let pixel = 0; pixel < flags.length; pixel++) {
    let mask = flags[pixel]
    const index = pixel * 4
    const red = after[index] - before[index]
    const green = after[index + 1] - before[index + 1]
    const blue = after[index + 2] - before[index + 2]
    const absRed = Math.abs(red)
    const absGreen = Math.abs(green)
    const absBlue = Math.abs(blue)
    const edit = (absRed + absGreen + absBlue) / 3
    const changed = absRed >= 2 || absGreen >= 2 || absBlue >= 2
    const lumaDrift = 0.2126 * red + 0.7152 * green + 0.0722 * blue
    const measureTexture = texture && mask & textureBits && pixel >= width && pixel < flags.length - width
      && pixel % width > 0 && pixel % width < width - 1
    const neighbors = measureTexture ? mask & flags[pixel - 1] & flags[pixel + 1] & flags[pixel - width] & flags[pixel + width] & textureBits : 0
    const beforeTexture = neighbors ? highpass(before, index, pitch) : 0
    const afterTexture = neighbors ? highpass(after, index, pitch) : 0
    const useReference = reference && (mask & referenceBits)
    const beforeRef = useReference ? rgbError(before, reference, index) : 0
    const afterRef = useReference ? rgbError(after, reference, index) : 0
    const pairedAfter = useReference && cleanOutput ? rgbError(after, cleanOutput, index) : 0
    const cleanEdit = useReference && cleanOutput ? rgbError(reference, cleanOutput, index) : 0
    while (mask) {
      const flag = mask & -mask
      mask ^= flag
      const item = totals[31 - Math.clz32(flag)]
      item.pixels++
      item.changed += Number(changed)
      item.different += Number(edit > 0)
      item.edit += edit
      if (flag & referenceBits) {
        item.before += beforeRef
        item.after += afterRef
        item.pairedAfter += pairedAfter
        item.cleanEdit += cleanEdit
      }
      if (flag & driftBits) {
        item.lumaDrift += lumaDrift
        item.redGreenDrift += red - green
        item.blueGreenDrift += blue - green
      }
      if (neighbors & flag) {
        item.texturePixels++
        item.highpassBefore += beforeTexture
        item.highpassAfter += afterTexture
      }
    }
  }
  return Object.fromEntries(totals.flatMap((item, index) => {
    const { pixels } = item
    if (!pixels)
      return []
    const region = regions[index]
    const result = { pixels, different: item.different, mae: round(item.edit / pixels), changed: round(item.changed / pixels) }
    if (reference && (bit(region) & referenceBits)) {
      result.referenceBefore = round(item.before / pixels)
      result.referenceAfter = round(item.after / pixels)
      if (item.before > 0)
        result.recovery = round(1 - item.after / item.before)
      if (cleanOutput) {
        result.pairedReferenceAfter = round(item.pairedAfter / pixels)
        result.cleanDrift = round(item.cleanEdit / pixels)
        if (item.before > 0)
          result.pairedRecovery = round(1 - item.pairedAfter / item.before)
      }
    }
    if (bit(region) & driftBits) {
      result.lumaDrift = round(item.lumaDrift / pixels)
      result.redGreenDrift = round(item.redGreenDrift / pixels)
      result.blueGreenDrift = round(item.blueGreenDrift / pixels)
    }
    if (item.texturePixels) {
      result.highpassBefore = round(item.highpassBefore / item.texturePixels)
      result.highpassAfter = round(item.highpassAfter / item.texturePixels)
      if (item.highpassBefore > 0)
        result.textureRetention = round(item.highpassAfter / item.highpassBefore)
    }
    return [[region, result]]
  }))
}

async function png(canvas) {
  const blob = await canvas.convertToBlob({ type: 'image/png' })
  const data = new Uint8Array(await blob.arrayBuffer())
  return data.toBase64()
}

export async function start({ names, effects, strength }) {
  const renderers = await Promise.all(names.map(async (name) => {
    const rendererModule = await import(`/${name}.js`)
    const overlay = document.createElement('canvas')
    const { prepare } = createRendererAdapter(rendererModule, overlay)
    const gl = overlay.getContext('webgl2')
    const rendererInfo = gl.getExtension('WEBGL_debug_renderer_info')
    const device = rendererInfo && gl.getParameter(rendererInfo.UNMASKED_RENDERER_WEBGL)
    return { name, overlay, prepare, gl, device }
  }))
  const segment = prepareSegmentation()
  return {
    environment: { webgl: renderers[0].device },
    async run({ sample, masks, keepPng, rectangles }) {
      const frame = await bitmap(sample.image)
      const { height, width } = frame
      const resources = new Set([frame])
      try {
        const reference = masks.injected_detail && await bitmap(sample.reference)
        if (reference)
          resources.add(reference)
        if (width !== sample.width || height !== sample.height)
          throw new Error(`Decoded ${width} × ${height}, expected ${sample.width} × ${sample.height}`)
        const { skin, delegate } = await segment(frame)
        if (skin)
          resources.add(skin.mask)
        const result = { skinCount: Number(Boolean(skin)), delegate, scores: {}, errors: [] }
        const context = canvas2d(width, height)
        if (keepPng)
          result.images = {}
        if (keepPng) {
          context.drawImage(frame, 0, 0)
          result.images.before = await png(context.canvas)
          if (reference) {
            context.drawImage(reference, 0, 0)
            result.images.reference = await png(context.canvas)
          }
        }
        let clean
        if (reference) {
          context.drawImage(reference, 0, 0)
          clean = context.getImageData(0, 0, width, height).data
        }
        context.drawImage(frame, 0, 0)
        const before = context.getImageData(0, 0, width, height).data
        const flags = await prepareRegions(width, height, masks, skin, rectangles)
        const video = { videoWidth: width, videoHeight: height }
        for (const { name, overlay, prepare, gl } of renderers) {
          const drawFrame = skin && prepare(skin, name === 'baseline' ? frame : undefined)
          function draw(image, smoothing) {
            context.drawImage(image, 0, 0)
            if (drawFrame) {
              const output = drawFrame(video, { smoothing }, { image, skinGain: 1 })
              const error = gl.getError()
              if (error !== gl.NO_ERROR)
                throw new Error(`WebGL error ${error}`)
              context.drawImage(overlay, output.x, output.y)
            }
            return context.getImageData(0, 0, width, height).data
          }
          const scores = result.scores[name] = {}
          for (const effect of effects) {
            try {
              const texture = effect === 'smoothing'
              const smoothing = texture ? strength : 0
              const cleanOutput = reference && texture ? draw(reference, smoothing) : undefined
              const after = draw(frame, smoothing)
              const metrics = score(flags, before, after, { width, reference: clean, cleanOutput, texture })
              const statistics = { regions: metrics, noOp: metrics.image.different === 0 }
              if ((effect === 'none' || strength === 0) && !statistics.noOp)
                result.errors.push({ renderer: name, effect, error: `Zero-strength pass changed ${metrics.image.different} pixels` })
              if (keepPng)
                result.images[`${name}-${effect}`] = await png(context.canvas)
              scores[effect] = statistics
            }
            catch (error) {
              result.errors.push({ renderer: name, effect, error: error.message })
            }
          }
        }
        return result
      }
      finally {
        for (const resource of resources)
          resource.close()
      }
    },
  }
}
