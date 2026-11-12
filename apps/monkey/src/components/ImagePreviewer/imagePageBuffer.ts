import type { ImagePreviewPage, ImagePreviewSource } from '@/hooks/useDriveList/imagePreviewSource'

export const IMAGE_PAGE_PREFETCH_DISTANCE = 12

type Direction = -1 | 1
interface BufferedPage {
  page?: ImagePreviewPage
  task?: Promise<ImagePreviewPage>
  taking: boolean
}

/** 取消的是本次翻页等待；已经推进数据源游标的页面仍留在缓冲中。 */
function waitForPage(task: Promise<ImagePreviewPage>, signal: AbortSignal, lifetime: AbortSignal) {
  signal.throwIfAborted()
  lifetime.throwIfAborted()
  return new Promise<ImagePreviewPage>((resolve, reject) => {
    function abort() {
      reject(signal.aborted ? signal.reason : lifetime.reason)
    }
    lifetime.addEventListener('abort', abort, { once: true })
    signal.addEventListener('abort', abort, { once: true })
    task.then(resolve, reject).finally(() => {
      signal.removeEventListener('abort', abort)
      lifetime.removeEventListener('abort', abort)
    })
  })
}

/** 只准备相邻一页，不改变图库、当前图片或数据源的所有权。 */
export function createImagePageBuffer(source: ImagePreviewSource) {
  const controller = new AbortController()
  const previous: BufferedPage = { taking: false }
  const next: BufferedPage = { taking: false }
  let tail: Promise<unknown> = Promise.resolve()
  let automaticPaused = false

  function slot(direction: Direction) {
    return direction === -1 ? previous : next
  }

  function hasMore(direction: Direction) {
    const buffered = slot(direction)
    return !controller.signal.aborted && (!!buffered.page || !!buffered.task || (direction === -1 ? source.hasPrevious : source.hasNext))
  }

  function load(direction: Direction, automatic = false): Promise<ImagePreviewPage> {
    controller.signal.throwIfAborted()
    const buffered = slot(direction)
    if (buffered.page)
      return Promise.resolve(buffered.page)
    if (buffered.task)
      return buffered.task
    const task: Promise<ImagePreviewPage> = tail.then(async () => {
      controller.signal.throwIfAborted()
      if (automatic && automaticPaused)
        throw new Error('图片分页预加载已暂停')
      const page = await source.load(direction, controller.signal)
      controller.signal.throwIfAborted()
      buffered.page = page
      if (!automatic)
        automaticPaused = false
      return page
    }).catch((cause) => {
      automaticPaused = true
      throw cause
    }).finally(() => {
      if (buffered.task === task)
        buffered.task = undefined
    })
    buffered.task = task
    tail = task.catch(() => {})
    return task
  }

  /** 提前准备相邻页；失败后暂停自动读取，由明确的翻页操作恢复。 */
  function prefetch(direction: Direction) {
    if (automaticPaused || !hasMore(direction))
      return Promise.resolve(undefined)
    return load(direction, true).catch(() => undefined)
  }

  async function take(direction: Direction, signal: AbortSignal): Promise<ImagePreviewPage> {
    signal.throwIfAborted()
    controller.signal.throwIfAborted()
    const buffered = slot(direction)
    if (buffered.taking)
      throw new Error('正在切换图片页，请稍候')
    buffered.taking = true
    try {
      const page = await waitForPage(load(direction), signal, controller.signal)
      signal.throwIfAborted()
      controller.signal.throwIfAborted()
      buffered.page = undefined
      return page
    }
    finally {
      buffered.taking = false
    }
  }

  function dispose() {
    controller.abort()
    previous.page = undefined
    next.page = undefined
    source.signal.removeEventListener('abort', dispose)
  }
  source.signal.addEventListener('abort', dispose, { once: true })
  if (source.signal.aborted)
    dispose()

  return { prefetch, take, hasMore, dispose }
}
