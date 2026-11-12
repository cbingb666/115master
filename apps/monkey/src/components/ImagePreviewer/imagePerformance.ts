/** 本地显示失败不属于 API 流控，不应暂停其他图片的下载。 */
export class ImagePerformanceError extends Error {
  constructor() {
    super('当前设备显示原图较慢，使用预览图')
    this.name = 'ImagePerformanceError'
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

/** 观察实际解码、上传纹理及过渡期间的帧间隔；不做额外图片或 API 探测。 */
export async function withImagePerformance<T>(work: (signal: AbortSignal) => Promise<T>, signal: AbortSignal): Promise<T> {
  signal.throwIfAborted()
  const controller = new AbortController()
  const abort = () => controller.abort(signal.reason)
  signal.addEventListener('abort', abort, { once: true })
  const timeout = setTimeout(() => controller.abort(new ImagePerformanceError()), 8000)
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
      /** 兼容 30Hz / 60Hz / 高刷屏；单次普通抖动不触发降级。 */
      const budget = Math.max(64, baseline * 3)
      if (elapsed > budget) {
        slowFrames++
        delayedTime += elapsed - baseline
      }
      else {
        baseline = baseline * 0.8 + Math.min(elapsed, 1000 / 30) * 0.2
      }
      if (elapsed >= 250 || (slowFrames >= 2 && delayedTime >= 120))
        controller.abort(new ImagePerformanceError())
    }
    if (!controller.signal.aborted)
      frame = requestAnimationFrame(sample)
  }
  if (canMeasure) {
    document.addEventListener('visibilitychange', visibility)
    frame = requestAnimationFrame(sample)
  }
  try {
    const result = await work(controller.signal)
    // decode() 完成不代表纹理已绘制，提交后再观察两个显示帧。
    await waitForPaint(controller.signal)
    await waitForPaint(controller.signal)
    controller.signal.throwIfAborted()
    return result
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

/** 取消旧图片时立即释放解码引用，避免快速切图积压。 */
export function decodePreviewImage(image: HTMLImageElement, signal: AbortSignal) {
  signal.throwIfAborted()
  return new Promise<void>((resolve, reject) => {
    function finish(error?: unknown) {
      signal.removeEventListener('abort', abort)
      if (error)
        reject(error)
      else
        resolve()
    }
    function abort() {
      image.src = ''
      finish(signal.reason)
    }
    signal.addEventListener('abort', abort, { once: true })
    try {
      image.decode().then(() => finish(), finish)
    }
    catch (error) {
      finish(error)
    }
  })
}
