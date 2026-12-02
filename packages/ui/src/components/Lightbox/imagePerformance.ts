export class LightboxImagePerformanceError extends Error {
  constructor() {
    super('当前设备显示原图较慢，使用预览图')
    this.name = 'LightboxImagePerformanceError'
  }
}

function waitForPaint(signal: AbortSignal) {
  signal.throwIfAborted()
  if (typeof requestAnimationFrame !== 'function' || document.hidden)
    return Promise.resolve()
  return new Promise<void>((resolve, reject) => {
    const frame = requestAnimationFrame(finish)
    function cleanup() {
      cancelAnimationFrame(frame)
      signal.removeEventListener('abort', abort)
      document.removeEventListener('visibilitychange', visibility)
    }
    function finish() {
      cleanup()
      resolve()
    }
    function abort() {
      cleanup()
      reject(signal.reason)
    }
    function visibility() {
      if (document.hidden)
        finish()
    }
    signal.addEventListener('abort', abort, { once: true })
    document.addEventListener('visibilitychange', visibility)
  })
}

/** Observe frame timing during decoding, texture upload and the transition. */
export async function withImagePerformance(work: (signal: AbortSignal) => Promise<void>, signal: AbortSignal): Promise<void> {
  signal.throwIfAborted()
  const controller = new AbortController()
  const abort = () => controller.abort(signal.reason)
  signal.addEventListener('abort', abort, { once: true })
  const timeout = setTimeout(() => controller.abort(new LightboxImagePerformanceError()), 8000)
  let frame: number | undefined
  let previous = performance.now()
  let baseline = 1000 / 60
  let slowFrames = 0
  let delayedTime = 0
  const visibility = () => {
    previous = performance.now()
  }
  const canMeasure = typeof requestAnimationFrame === 'function' && typeof document !== 'undefined'
  function sample(now: number) {
    const elapsed = now - previous
    previous = now
    if (!document.hidden && elapsed > 0) {
      /** Adapt to the display's refresh rate and tolerate one moderate delay. */
      const budget = Math.max(64, baseline * 3)
      if (elapsed > budget) {
        slowFrames++
        delayedTime += elapsed - baseline
      }
      else {
        baseline = baseline * 0.8 + Math.min(elapsed, 1000 / 30) * 0.2
      }
      if (elapsed >= 250 || (slowFrames >= 2 && delayedTime >= 120))
        controller.abort(new LightboxImagePerformanceError())
    }
    if (!controller.signal.aborted)
      frame = requestAnimationFrame(sample)
  }
  if (canMeasure) {
    document.addEventListener('visibilitychange', visibility)
    frame = requestAnimationFrame(sample)
  }
  try {
    await work(controller.signal)
    // Decoding can finish before the texture is painted.
    await waitForPaint(controller.signal)
    await waitForPaint(controller.signal)
    controller.signal.throwIfAborted()
  }
  finally {
    clearTimeout(timeout)
    signal.removeEventListener('abort', abort)
    if (frame !== undefined)
      cancelAnimationFrame(frame)
    if (canMeasure)
      document.removeEventListener('visibilitychange', visibility)
  }
}

/** Decode the current source and release it if aborted before decoding finishes. */
export async function decodeImage(image: HTMLImageElement, signal: AbortSignal): Promise<void> {
  signal.throwIfAborted()
  const src = image.getAttribute('src')
  return new Promise<void>((resolve, reject) => {
    function cleanup() {
      signal.removeEventListener('abort', abort)
    }
    function fail(cause: unknown) {
      cleanup()
      reject(cause)
    }
    function abort() {
      if (image.getAttribute('src') === src)
        image.removeAttribute('src')
      fail(signal.reason)
    }
    signal.addEventListener('abort', abort, { once: true })
    try {
      void image.decode().then(() => {
        cleanup()
        resolve()
      }, fail)
    }
    catch (error) {
      fail(error)
    }
  })
}
