/** 最小模糊半径为 6 CSS px。仅缩小模糊层，原视频、暗幕和文字保持原分辨率。 */
const sample = 4

function blur(ctx: CanvasRenderingContext2D, frame: HTMLCanvasElement, radius: number, saturation: number) {
  ctx.clearRect(0, 0, frame.width, frame.height)
  ctx.filter = `blur(${radius / sample}px) saturate(${saturation}%)`
  ctx.drawImage(frame, 0, 0)
  ctx.filter = 'none'
}

function mask(ctx: CanvasRenderingContext2D, gradient: CanvasGradient) {
  ctx.globalCompositeOperation = 'destination-in'
  ctx.fillStyle = gradient
  ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height)
  ctx.globalCompositeOperation = 'source-over'
}

function gradient(ctx: CanvasRenderingContext2D, top: number, stops: [number, number][]) {
  const height = ctx.canvas.height
  const result = ctx.createLinearGradient(0, height * top, 0, height)
  for (const [offset, alpha] of stops)
    result.addColorStop(offset, `rgba(0,0,0,${alpha})`)
  return result
}

export function startMovieBackdrop(canvas: HTMLCanvasElement) {
  const stage = canvas.closest('[data-movie-info-state]')
  const host = stage?.querySelector<HTMLElement>('[data-app-player-media-host]')
  const zoom = host?.parentElement
  const video = host?.querySelector<HTMLVideoElement>(':scope > video')
  if (!host || !zoom || !video || video.mediaKeys || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA)
    return
  if (!video.requestVideoFrameCallback || typeof ResizeObserver === 'undefined' || typeof DOMMatrix === 'undefined')
    return

  /** 调色、美颜和变换后的画面与 video 原帧不同，交给原来的 CSS 合成。 */
  const canSample = () => video.parentElement === host && video.videoWidth && video.videoHeight
    && !host.querySelector('canvas:not([hidden])') && !zoom.style.transform
    && new DOMMatrix(host.style.transform || undefined).isIdentity
  if (!canSample())
    return

  const output = canvas.getContext('2d')
  if (!output || !('filter' in output))
    return
  const frame = document.createElement('canvas').getContext('2d', { alpha: false })
  const soft = document.createElement('canvas').getContext('2d')
  const deep = document.createElement('canvas').getContext('2d')
  if (!frame || !soft || !deep)
    return

  const buffers = [output, frame, soft, deep]
  const controller = new AbortController()
  const { signal } = controller
  const stop = () => controller.abort()
  let pending: number | undefined
  let visual = 0
  let cover = 0
  let softMask: CanvasGradient
  let deepMask: CanvasGradient

  /** 先画深层再从背后叠入浅层，保留两层各自的透明度，不必再分配一张蒙版画布。 */
  const compose = () => {
    const partial = visual * (1 - cover)
    output.clearRect(0, 0, canvas.width, canvas.height)
    if (partial) {
      output.globalAlpha = partial
      output.drawImage(deep.canvas, 0, 0)
      output.globalAlpha = 1
      mask(output, deepMask)
      output.globalCompositeOperation = 'destination-over'
      output.globalAlpha = partial
      output.drawImage(soft.canvas, 0, 0)
      output.globalCompositeOperation = 'source-over'
    }
    if (cover) {
      output.globalAlpha = visual * cover
      output.drawImage(deep.canvas, 0, 0)
    }
    output.globalAlpha = 1
  }

  const paint = () => {
    if (signal.aborted || !softMask)
      return
    if (!video.videoWidth || !video.videoHeight) {
      stop()
      return
    }
    const { width, height } = canvas
    const scale = Math.min(width / video.videoWidth, height / video.videoHeight)
    const w = video.videoWidth * scale
    const h = video.videoHeight * scale
    try {
      frame.fillRect(0, 0, width, height)
      frame.drawImage(video, (width - w) / 2, (height - h) / 2, w, h)
      if (cover < 1) {
        blur(soft, frame.canvas, 6, 108)
        mask(soft, softMask)
        frame.drawImage(soft.canvas, 0, 0)
      }
      blur(deep, frame.canvas, 16, 118)
      compose()
      if (!canvas.hasAttribute('data-ready'))
        canvas.setAttribute('data-ready', '')
      if (pending === undefined) {
        pending = video.requestVideoFrameCallback(() => {
          pending = undefined
          paint()
        })
      }
    }
    catch {
      stop()
    }
  }

  const size = new ResizeObserver(([entry]) => {
    const width = Math.ceil(entry.contentRect.width / sample)
    const height = Math.ceil(entry.contentRect.height / sample)
    if (signal.aborted || !width || !height || (softMask && width === canvas.width && height === canvas.height))
      return
    for (const ctx of buffers) {
      ctx.canvas.width = width
      ctx.canvas.height = height
    }
    /** 与 MovieInfoOverlay.module.css 的两段渐变保持一致。 */
    softMask = gradient(soft, 0.12, [[0, 0], [0.1, 0.22], [0.2, 0.65], [0.32, 1]])
    deepMask = gradient(deep, 0.28, [[0, 0], [0.12, 0.18], [0.26, 0.58], [0.42, 1]])
    paint()
  })
  const changes = new MutationObserver(() => {
    if (!canSample())
      stop()
  })
  changes.observe(zoom, { subtree: true, childList: true, attributes: true, attributeFilter: ['hidden', 'style'] })
  size.observe(canvas)
  video.addEventListener('emptied', stop, { signal })
  video.addEventListener('resize', paint, { signal })
  for (const ctx of buffers)
    ctx.canvas.addEventListener('contextlost', stop, { signal })
  signal.addEventListener('abort', () => {
    if (pending !== undefined)
      video.cancelVideoFrameCallback(pending)
    size.disconnect()
    changes.disconnect()
    canvas.removeAttribute('data-ready')
    for (const ctx of buffers)
      ctx.canvas.width = 0
  }, { once: true })

  return {
    stop,
    update(progress: number, scroll: number) {
      if (signal.aborted || (visual === progress && cover === scroll))
        return
      const refresh = (cover === 1) !== (scroll === 1)
      visual = progress
      cover = scroll
      if (!softMask)
        return
      if (refresh)
        paint()
      else
        compose()
    },
  }
}
