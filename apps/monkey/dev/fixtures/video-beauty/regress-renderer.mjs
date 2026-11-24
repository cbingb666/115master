export function prepareDraw(renderer, skin, frozenReference) {
  if (!frozenReference || renderer.setSkin) {
    renderer.setSkin(skin)
    return renderer.draw.bind(renderer)
  }

  /** Older renderers used a color guide with the same alpha as the skin mask. */
  const original = new OffscreenCanvas(skin.mask.width, skin.mask.height).getContext('2d')
  original.drawImage(frozenReference, 0, 0, skin.mask.width, skin.mask.height)
  const reference = original.canvas.transferToImageBitmap()
  original.drawImage(reference, 0, 0)
  original.globalCompositeOperation = 'destination-in'
  original.drawImage(skin.mask, 0, 0)
  const mask = original.canvas.transferToImageBitmap()
  const { bounds } = skin
  try {
    renderer.setSkins([{ mask, reference, bounds, anchors: bounds }], false)
  }
  finally {
    mask.close()
    reference.close()
  }

  return (video, { smoothing }, { image, matchMacVideoOverlay, skinGain }) => {
    const strengths = { smoothing, pores: 0, blemishes: 0, brightness: 0 }
    const faces = [{ index: 0, gain: skinGain, bounds, referenceAge: 0 }]
    const frame = { image, matchMacVideoOverlay, faces, debugLayer: 'all' }
    return renderer.draw.length === 5
      ? renderer.draw(video, strengths, { skinTone: false }, false, frame)
      : renderer.draw(video, strengths, false, frame)
  }
}

export function createRendererAdapter(rendererModule, canvas) {
  if (rendererModule.createVideoColorRenderer) {
    const renderer = rendererModule.createVideoColorRenderer(canvas)
    const neutralGrade = rendererModule.NEUTRAL_COLOR_GRADE
    return {
      renderer,
      prepare(skin) {
        renderer.setSkin(skin)
        return (video, { smoothing }, { image, matchMacVideoOverlay, skinGain = 1, ganCorrection }) => {
          const strength = smoothing * skinGain
          const beauty = strength > 0
            ? (ganCorrection
                ? {
                    kind: 'gan',
                    strength,
                    residual: {
                      roi: ganCorrection.roi,
                      pixels: ganCorrection.pixels,
                      size: ganCorrection.size ?? Math.round(Math.sqrt(ganCorrection.pixels.length / 3)),
                    },
                  }
                : { kind: 'guided', strength })
            : undefined
          return renderer.draw({
            source: image,
            width: video.videoWidth,
            height: video.videoHeight,
            colorGrade: neutralGrade,
            matchMacVideoOverlay,
            beauty,
          })
        }
      },
    }
  }

  const renderer = rendererModule.createBeautyRenderer(canvas)
  return {
    renderer,
    prepare(skin, frozenReference) {
      return prepareDraw(renderer, skin, frozenReference)
    },
  }
}
