type PreviewRequestPriority = 'foreground' | 'normal' | 'background'

export interface PreviewRequestOptions {
  /** 在实际执行前读取，预取命中当前图片时可提升原请求而不重新入队。 */
  priority?: PreviewRequestPriority | (() => PreviewRequestPriority)
}

interface QueuedRequest {
  signal: AbortSignal
  priority: () => PreviewRequestPriority
  execute: () => Promise<void>
  reject: (reason: unknown) => void
  detach: () => void
}

/** 分页与原图链接共享队列；关闭预览不能通过重新打开绕过冷却。 */
const queue: QueuedRequest[] = []
const priorityOrder = { foreground: 2, normal: 1, background: 0 } as const
let running = false
let pumpQueued = false
let wakeTimer: ReturnType<typeof setTimeout> | undefined
let nextRequestAt = 0
let pausedUntil = 0
const REQUEST_TIMEOUT = 10_000

function pausedError() {
  return new Error('预览请求暂时暂停，请稍后重试')
}

function remove(request: QueuedRequest) {
  const index = queue.indexOf(request)
  if (index >= 0)
    queue.splice(index, 1)
  request.detach()
}

function schedulePump() {
  if (wakeTimer !== undefined) {
    clearTimeout(wakeTimer)
    wakeTimer = undefined
  }
  if (running || pumpQueued)
    return
  pumpQueued = true
  // 同一轮入队先完成，再选择优先级；不在节流等待期间锁定后台请求。
  void Promise.resolve().then(() => {
    pumpQueued = false
    pump()
  })
}

function pump() {
  if (running)
    return
  if (Date.now() < pausedUntil) {
    for (const request of queue.splice(0)) {
      request.detach()
      request.reject(request.signal.aborted ? request.signal.reason : pausedError())
    }
    return
  }
  if (!queue.length)
    return
  const wait = nextRequestAt - Date.now()
  if (wait > 0) {
    wakeTimer = setTimeout(() => {
      wakeTimer = undefined
      pump()
    }, wait)
    return
  }

  let selected: QueuedRequest | undefined
  let highest = -1
  for (const request of [...queue]) {
    if (request.signal.aborted) {
      remove(request)
      request.reject(request.signal.reason)
      continue
    }
    try {
      const priority = priorityOrder[request.priority()] ?? priorityOrder.normal
      if (priority > highest) {
        highest = priority
        selected = request
      }
    }
    catch (cause) {
      remove(request)
      request.reject(cause)
    }
  }
  if (!selected)
    return
  remove(selected)
  running = true
  // execute 收敛任务结果；底层响应取消并结束后才释放串行槽位。
  void selected.execute().finally(() => {
    running = false
    schedulePump()
  })
}

async function execute<T>(task: (signal: AbortSignal) => Promise<T>, signal: AbortSignal): Promise<T> {
  signal.throwIfAborted()
  nextRequestAt = Date.now() + 1000
  const active = new AbortController()
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    active.abort(new DOMException('预览请求超时，请稍后重试', 'TimeoutError'))
  }, REQUEST_TIMEOUT)
  const abort = () => {
    clearTimeout(timer)
    active.abort(signal.reason)
  }
  signal.addEventListener('abort', abort, { once: true })
  try {
    /** 等待底层请求响应 abort 后结束，不能用 race 留下仍在运行的并行请求。 */
    const result = await task(active.signal)
    active.signal.throwIfAborted()
    return result
  }
  catch (cause) {
    if (!signal.aborted || timedOut)
      pausedUntil = Date.now() + 60_000
    throw active.signal.aborted ? active.signal.reason : cause
  }
  finally {
    clearTimeout(timer)
    signal.removeEventListener('abort', abort)
  }
}

export function schedulePreviewRequest<T>(task: (signal: AbortSignal) => Promise<T>, signal: AbortSignal, options: PreviewRequestOptions = {}): Promise<T> {
  if (signal.aborted)
    return Promise.reject(signal.reason)
  if (Date.now() < pausedUntil)
    return Promise.reject(pausedError())
  return new Promise((resolve, reject) => {
    let request: QueuedRequest
    const abort = () => {
      remove(request)
      reject(signal.reason)
      schedulePump()
    }
    request = {
      signal,
      priority: () => typeof options.priority === 'function' ? options.priority() : options.priority ?? 'normal',
      execute: () => execute(task, signal).then(resolve, reject),
      reject,
      detach: () => signal.removeEventListener('abort', abort),
    }
    signal.addEventListener('abort', abort, { once: true })
    queue.push(request)
    schedulePump()
  })
}
