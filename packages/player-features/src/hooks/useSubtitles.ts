import type { PlaybackCore, VideoSource } from '@115master/player-session'
import type { Ref } from 'vue'
import type { Subtitle } from '../types.js'
import { xPlayerLogger } from '@115master/player-session'
import { computed, onScopeDispose, ref, shallowRef, watch } from 'vue'
import { parseAssSubtitle } from '../subtitle/ass.js'
import { DamagedSubtitleError, decodeSubtitleText as defaultDecodeSubtitleText } from '../subtitle/encoding.js'
import { parseSubtitlePreview } from '../subtitle/preview/parseSubtitlePreview.js'

const maxLocalFileSize = 5 * 1024 * 1024

export interface SubtitlesOptions {
  playerCore: Readonly<Ref<Pick<PlaybackCore, 'canplay' | 'duration' | 'seek' | 'play'> | undefined>>
  sources: Readonly<Ref<readonly VideoSource[]>>
  getCurrentSource: () => VideoSource | null | undefined
  subtitles: Readonly<Ref<readonly Subtitle[] | null>>
  subtitlesLoading: Readonly<Ref<boolean>>
  subtitlesReady: Readonly<Ref<boolean>>
  getSubtitleChange: () => ((subtitle: Subtitle | null) => void) | undefined
  wakeControls: () => void
  panelOpen?: Ref<boolean>
  logger?: Pick<typeof xPlayerLogger, 'error'>
  decodeSubtitleText?: typeof defaultDecodeSubtitleText
}

export function useSubtitles(options: SubtitlesOptions) {
  const { decodeSubtitleText = defaultDecodeSubtitleText, logger = xPlayerLogger } = options
  const decodedText = new WeakMap<Blob, string>()
  async function readText(raw: Blob) {
    const cached = decodedText.get(raw)
    if (cached !== undefined)
      return cached
    const text = await decodeSubtitleText(raw)
    decodedText.set(raw, text)
    return text
  }
  /** 当前字幕 */
  const current = ref<Subtitle | null>(null)
  const added = shallowRef<Subtitle[]>([])
  const list = computed(() => [...new Map([
    ...(options.subtitles.value ?? []),
    ...added.value,
  ].map(item => [item.id, item])).values()])
  const delays = shallowRef(new Map<string, number>())
  const delay = computed(() => current.value ? getDelay(current.value.id) : 0)
  const importing = shallowRef(false)
  const importError = shallowRef<string | null>(null)
  const localFileIds = new Map<string, string>()
  let localFileSequence = 0
  let sessionRevision = 0
  let disposed = false
  let failedImport = false
  const pending = shallowRef<Subtitle | null>(null)
  const loadError = shallowRef<string | null>(null)
  const warning = shallowRef<{ kind: 'load' | 'render' | 'seek', message: string, cause: unknown }>()
  const failedSubtitle = shallowRef<Subtitle | null>(null)
  const unavailable = shallowRef(new Map<string, { subtitle: Subtitle, message: string }>())
  function unavailableReason(subtitle: Subtitle) {
    const entry = unavailable.value.get(subtitle.id)
    return entry && entry.subtitle.raw === subtitle.raw && entry.subtitle.url === subtitle.url && entry.subtitle.format === subtitle.format ? entry.message : null
  }
  let changeRequest: AbortController | undefined
  let rollbackSubtitle: Subtitle | null = null
  let replacedImportedSubtitle: Subtitle | null = null
  let manuallySelected = false
  const attemptedDefaults = new Set<string>()

  /** 侧栏独立于预览条目，查找中与空列表也能进入。 */
  const panelOpen = options.panelOpen ?? shallowRef(false)
  /** 预览与正在使用的字幕分别保存，阅读不改变播放内容。 */
  const previewId = shallowRef<string | null>(null)
  const previewed = computed(() => list.value?.find(item => item.id === previewId.value) ?? null)
  const previewSeeking = shallowRef(false)
  let previewRevision = 0
  let seekRequest: object | undefined

  function openPanel() {
    closePreview()
    panelOpen.value = true
  }

  function closePanel() {
    closePreview()
    panelOpen.value = false
  }

  function openPreview(subtitle: Subtitle) {
    if (!list.value.some(item => item.id === subtitle.id))
      return
    panelOpen.value = true
    if (previewId.value !== subtitle.id) {
      previewRevision++
      previewId.value = subtitle.id
    }
  }

  function closePreview() {
    previewRevision++
    previewId.value = null
  }

  function returnToList() {
    openPanel()
  }

  async function seekPreview(time: number, searchPreview?: { subtitle: Subtitle, isCurrent: () => boolean }) {
    const subtitle = searchPreview?.subtitle ?? previewed.value
    const core = options.playerCore.value
    if (!subtitle || !core?.canplay || previewSeeking.value
      || !Number.isFinite(core.duration) || core.duration <= 0
      || !Number.isFinite(time) || time < 0) {
      return
    }

    const revision = previewRevision
    const sources = options.sources.value
    const source = options.getCurrentSource()
    const request = {}
    seekRequest = request
    previewSeeking.value = true
    const isCurrent = () => (searchPreview ? searchPreview.isCurrent() : revision === previewRevision && previewed.value?.id === subtitle.id && list.value.some(item => item.id === subtitle.id))
      && !disposed
      && core === options.playerCore.value
      && sources === options.sources.value
      && source === options.getCurrentSource()

    try {
      if (current.value?.id !== subtitle.id || changeRequest) {
        const controller = beginChange(false, !!searchPreview)
        let stop: (() => void) | undefined
        const cancel = () => {
          stop?.()
          if (seekRequest === request) {
            seekRequest = undefined
            previewSeeking.value = false
          }
        }
        controller.signal.addEventListener('abort', cancel, { once: true })
        stop = watch(isCurrent, (valid) => {
          if (!valid) {
            if (changeRequest === controller)
              cancelChange()
            else
              controller.abort()
          }
        }, { flush: 'sync' })
        try {
          if (!await select(subtitle, false, !!searchPreview, controller) || !isCurrent())
            return
        }
        finally {
          stop()
          controller.signal.removeEventListener('abort', cancel)
        }
      }
      if (!isCurrent() || !core.canplay || !Number.isFinite(core.duration) || core.duration <= 0)
        return
      const outcome = await core.seek(Math.max(0, Math.min(time + getDelay(subtitle.id), core.duration)))
      if (outcome === 'cancelled' || !isCurrent() || seekRequest !== request || current.value?.id !== subtitle.id || !core.canplay)
        return
      await core.play()
      if (isCurrent() && warning.value?.kind === 'seek')
        warning.value = undefined
    }
    catch (error) {
      if (isCurrent()) {
        warning.value = { kind: 'seek', message: '无法从这句字幕开始播放', cause: error }
        logger.error('字幕时间轴播放失败')
      }
    }
    finally {
      /** 同一内核的跳转必须完成后才能再次跳转；旧内核不能结算新请求。 */
      if (seekRequest === request) {
        seekRequest = undefined
        previewSeeking.value = false
      }
    }
  }

  async function loadPreview(id: string, signal: AbortSignal) {
    const subtitle = list.value?.find(item => item.id === id)
    if (!subtitle)
      throw new Error('字幕不存在')
    if (subtitle.raw)
      return subtitle.raw
    if (!subtitle.url)
      throw new Error('字幕内容不可用')
    const response = await fetch(subtitle.url, { signal })
    if (!response.ok)
      throw new Error('字幕加载失败')
    return response.blob()
  }

  /** 上一个字幕 */
  const previousSubtitle = ref<Subtitle | null>(null)

  /** 默认字幕 */
  const defaultSubtitle = computed(() => {
    return (
      list.value?.find(s => s.default)
      ?? list.value?.[0]
      ?? null
    )
  })

  /** 当前字幕序号 */
  const currentIndex = computed(() => {
    if (!current.value || !list.value) {
      return null
    }
    const index = list.value.findIndex(
      sub => sub.id === current.value?.id,
    )
    return index !== -1 ? index + 1 : null
  })

  /** 字幕总数 */
  const total = computed(() => {
    return list.value?.length ?? 0
  })

  /** 是否有字幕 */
  const hasSubtitles = computed(() => {
    return total.value > 0
  })

  function cancelChange() {
    changeRequest?.abort()
    changeRequest = undefined
    pending.value = null
    importing.value = false
  }

  function clearError() {
    warning.value = undefined
    failedSubtitle.value = null
    loadError.value = null
    importError.value = null
    failedImport = false
  }

  function reportRenderError(id: string, error: unknown) {
    if (current.value?.id !== id)
      return
    failedSubtitle.value = current.value
    failedImport = added.value.some(item => item.id === id)
    if (failedImport) {
      added.value = added.value.filter(item => item.id !== id)
      const previousVersion = replacedImportedSubtitle ?? rollbackSubtitle
      if (previousVersion?.id === id) {
        // 同一条目的新内容不可用时，保留列表中此前可用的版本。
        added.value = [...added.value, previousVersion]
      }
      else {
        for (const [signature, fileId] of localFileIds) {
          if (fileId === id)
            localFileIds.delete(signature)
        }
      }
    }
    const message = '这份字幕暂时无法显示，请重试或选择其他字幕'
    loadError.value = message
    warning.value = { kind: 'render', message, cause: error }
    const fallback = rollbackSubtitle && list.value?.some(item => item.id === rollbackSubtitle?.id)
      ? rollbackSubtitle
      : null
    rollbackSubtitle = null
    replacedImportedSubtitle = null
    current.value = fallback
    previousSubtitle.value = fallback
    options.getSubtitleChange()?.(fallback)
    logger.error('显示字幕失败')
  }

  function getDelay(id: string): number {
    return delays.value.get(id) ?? normalizeDelay(list.value.find(item => item.id === id)?.delay)
  }

  function setDelay(value: number) {
    const subtitle = current.value
    if (!subtitle)
      return
    const next = normalizeDelay(value)
    delays.value = new Map(delays.value).set(subtitle.id, next)
    const updated = { ...subtitle, delay: next }
    current.value = updated
    previousSubtitle.value = updated
    options.getSubtitleChange()?.(updated)
  }

  function adjustDelay(delta: number) {
    if (Number.isFinite(delta))
      setDelay(delay.value + delta)
  }

  function resetDelay() {
    setDelay(0)
  }

  function beginChange(init: boolean, isImport: boolean) {
    cancelChange()
    clearError()
    if (!init) {
      manuallySelected = true
      options.wakeControls()
    }
    const controller = new AbortController()
    changeRequest = controller
    importing.value = isImport
    return controller
  }

  function finishChange(controller: AbortController) {
    if (changeRequest === controller) {
      changeRequest = undefined
      pending.value = null
      importing.value = false
    }
  }

  function failureMessage(error: unknown) {
    return error instanceof SubtitleSelectionError || error instanceof DamagedSubtitleError
      ? error.message
      : '字幕加载失败，请重试或选择其他字幕'
  }

  /** 内容可用后才切换；新的选择或关闭会取消前一个请求。 */
  async function select(subtitle: Subtitle | null, init: boolean, isImport: boolean, request?: AbortController): Promise<boolean> {
    if (disposed || request?.signal.aborted)
      return false
    const controller = request ?? beginChange(init, isImport)
    const sources = options.sources.value
    pending.value = subtitle
    try {
      if (!subtitle) {
        current.value = null
        rollbackSubtitle = null
        replacedImportedSubtitle = null
        if (!init)
          options.getSubtitleChange()?.(null)
        return true
      }
      if (!isImport && current.value?.id === subtitle.id)
        return true
      const format = subtitle.format.trim().toLowerCase()
      if (!['srt', 'vtt', 'ass', 'ssa'].includes(format))
        throw new SubtitleSelectionError('暂不支持这份字幕的格式，请选择其他字幕', true)
      let raw = subtitle.raw
      if (raw && isImport && raw.size > maxLocalFileSize)
        throw new SubtitleSelectionError('字幕文件超过 5 MB，请选择较小的字幕文件')
      if (!raw && subtitle.url) {
        const response = await fetch(subtitle.url, { signal: controller.signal })
        if (!response.ok)
          throw new SubtitleSelectionError('字幕加载失败，请重试')
        const content = await response.arrayBuffer()
        if (isImport && content.byteLength > maxLocalFileSize)
          throw new SubtitleSelectionError('字幕文件超过 5 MB，请选择较小的字幕文件')
        raw = new Blob([content], { type: response.headers.get('content-type') ?? '' })
      }
      if (!raw)
        throw new SubtitleSelectionError('字幕没有内容，请选择其他字幕', true)
      const text = await readText(raw)
      if (controller.signal.aborted)
        return false
      if (!text.trim())
        throw new SubtitleSelectionError('字幕没有内容，请选择其他字幕', true)
      const hasCues = ['ass', 'ssa'].includes(format) ? parseAssSubtitle(text).length > 0 : parseSubtitlePreview(text, format).length > 0
      if (!hasCues)
        throw new SubtitleSelectionError('这份字幕没有可显示的内容，请选择其他字幕', true)
      const subtitleDelay = delays.value.get(subtitle.id) ?? normalizeDelay(subtitle.delay)
      const prepared = { ...subtitle, format, delay: subtitleDelay, raw }
      replacedImportedSubtitle = isImport ? added.value.find(item => item.id === subtitle.id) ?? null : null
      if (isImport)
        added.value = [...added.value.filter(item => item.id !== subtitle.id), prepared]
      delays.value = new Map(delays.value).set(subtitle.id, subtitleDelay)
      rollbackSubtitle = current.value
      current.value = prepared
      if (unavailable.value.has(subtitle.id)) {
        const next = new Map(unavailable.value)
        next.delete(subtitle.id)
        unavailable.value = next
      }
      previousSubtitle.value = prepared
      if (!init)
        options.getSubtitleChange()?.(prepared)
      return true
    }
    catch (error) {
      if (!controller.signal.aborted) {
        failedSubtitle.value = subtitle
        failedImport = isImport
        loadError.value = failureMessage(error)
        if (sources === options.sources.value)
          warning.value = { kind: 'load', message: loadError.value, cause: error }
        if (subtitle && (error instanceof DamagedSubtitleError || (error instanceof SubtitleSelectionError && error.unavailable)))
          unavailable.value = new Map(unavailable.value).set(subtitle.id, { subtitle, message: error.message })
        if (isImport)
          importError.value = loadError.value
        logger.error('加载字幕失败')
      }
      return false
    }
    finally {
      finishChange(controller)
    }
  }

  function change(subtitle: Subtitle | null, init = false) {
    return select(subtitle, init, false)
  }

  function addSubtitle(subtitle: Subtitle) {
    return select(subtitle, false, true)
  }

  async function addLocalFile(file: File): Promise<boolean> {
    if (disposed)
      return false
    const controller = beginChange(false, true)
    const session = sessionRevision
    const sources = options.sources.value
    try {
      const format = file.name.split('.').pop()?.toLowerCase() ?? ''
      if (!['srt', 'vtt', 'ass', 'ssa'].includes(format))
        throw new SubtitleSelectionError('请选择 SRT、VTT、ASS 或 SSA 格式的字幕文件')
      if (file.size > maxLocalFileSize)
        throw new SubtitleSelectionError('字幕文件超过 5 MB，请选择较小的字幕文件')
      const content = await file.arrayBuffer()
      if (controller.signal.aborted)
        return false
      if (content.byteLength > maxLocalFileSize)
        throw new SubtitleSelectionError('字幕文件超过 5 MB，请选择较小的字幕文件')
      const raw = new Blob([content], { type: file.type })
      const text = await readText(raw)
      if (controller.signal.aborted)
        return false
      /** 内容参与身份判断，同名文件更新后不会误用旧字幕。 */
      const signature = JSON.stringify([file.name, format, text])
      const id = localFileIds.get(signature) ?? `local:${++localFileSequence}`
      const success = await select({ id, label: file.name, source: '本地', format, raw, srclang: '', kind: 'subtitles' }, false, true, controller)
      if (success && !controller.signal.aborted && session === sessionRevision)
        localFileIds.set(signature, id)
      return success && !controller.signal.aborted && session === sessionRevision
    }
    catch (error) {
      if (!controller.signal.aborted) {
        importError.value = error instanceof SubtitleSelectionError || error instanceof DamagedSubtitleError ? error.message : '无法读取字幕文件，请重新选择'
        if (sources === options.sources.value)
          warning.value = { kind: 'load', message: importError.value, cause: error }
      }
      return false
    }
    finally {
      finishChange(controller)
    }
  }

  function retryChange() {
    const subtitle = failedSubtitle.value
    return subtitle ? (failedImport ? addSubtitle(subtitle) : change(subtitle)) : Promise.resolve(false)
  }

  function applyPreview(id: string) {
    return previewed.value?.id === id ? change(previewed.value) : Promise.resolve(false)
  }

  /** 导航字幕 */
  const navigate = (direction: 1 | -1) => {
    const subtitles = list.value
    if (!subtitles || subtitles.length === 0) {
      return
    }

    /** 如果当前没有字幕，选择边界字幕（下一个选第一个，上一个选最后一个） */
    if (!current.value) {
      const fallbackIndex = direction === 1 ? 0 : subtitles.length - 1
      return change(subtitles[fallbackIndex])
    }

    /** 查找当前字幕的索引 */
    const currentIdx = subtitles.findIndex(sub => sub.id === current.value?.id)
    if (currentIdx === -1) {
      /** 当前字幕不在列表中，选择边界字幕 */
      const fallbackIndex = direction === 1 ? 0 : subtitles.length - 1
      return change(subtitles[fallbackIndex])
    }

    /** 计算下一个索引 */
    const nextIdx = currentIdx + direction

    /** 检查边界，如果超出边界则关闭字幕 */
    if (nextIdx >= 0 && nextIdx < subtitles.length) {
      return change(subtitles[nextIdx])
    }
    else {
      return change(null)
    }
  }

  /** 切换到下一个字幕 */
  const next = () => navigate(1)

  /** 切换到上一个字幕 */
  const prev = () => navigate(-1)

  /** 切换字幕开关 */
  const toggleEnabled = () => {
    if (current.value || pending.value) {
      return change(null)
    }
    else if (previousSubtitle.value) {
      return change(previousSubtitle.value)
    }
    else {
      return change(defaultSubtitle.value ?? null)
    }
  }

  function resetSession() {
    sessionRevision++
    cancelChange()
    clearError()
    closePanel()
    current.value = null
    previousSubtitle.value = null
    rollbackSubtitle = null
    replacedImportedSubtitle = null
    manuallySelected = false
    attemptedDefaults.clear()
    added.value = []
    delays.value = new Map()
    unavailable.value = new Map()
    localFileIds.clear()
  }

  // 新来源陆续到达时保留手动选择；外部列表显式清空才开始新的字幕会话。
  watch(() => options.subtitles.value, (external) => {
    if (!external?.length) {
      resetSession()
      return
    }
    const items = list.value
    if (previewId.value && !items.some(item => item.id === previewId.value))
      closePreview()
    if (current.value && !items.some(item => item.id === current.value?.id)) {
      current.value = null
      rollbackSubtitle = null
      replacedImportedSubtitle = null
    }
    if (previousSubtitle.value && !items.some(item => item.id === previousSubtitle.value?.id))
      previousSubtitle.value = null
    if (pending.value && !importing.value && !items.some(item => item.id === pending.value?.id))
      cancelChange()
    if (!manuallySelected && !current.value && !pending.value) {
      const saved = items.find(item => item.default && !attemptedDefaults.has(item.id))
      if (saved) {
        attemptedDefaults.add(saved.id)
        void change(saved, true)
      }
    }
  }, { immediate: true, flush: 'sync' })

  watch(() => options.sources.value, () => {
    warning.value = undefined
    closePanel()
  }, { flush: 'sync' })

  watch(options.playerCore, () => {
    previewRevision++
    seekRequest = undefined
    previewSeeking.value = false
  })

  onScopeDispose(() => {
    disposed = true
    resetSession()
    seekRequest = undefined
    previewSeeking.value = false
  })

  return {
    list,
    delay,
    getDelay,
    adjustDelay,
    resetDelay,
    addSubtitle,
    addLocalFile,
    readText,
    importing,
    importError,
    loading: options.subtitlesLoading,
    ready: options.subtitlesReady,
    current,
    pending,
    loadError,
    warning,
    failedSubtitle,
    unavailableReason,
    retryChange,
    reportRenderError,
    panelOpen,
    openPanel,
    closePanel,
    previewId,
    previewed,
    previewSeeking,
    openPreview,
    closePreview,
    returnToList,
    loadPreview,
    applyPreview,
    seekPreview,
    currentIndex,
    total,
    hasSubtitles,
    change,
    toggleEnabled,
    next,
    prev,
  }
}

function normalizeDelay(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value))
    return 0
  return Math.max(-10, Math.min(10, Math.round(value * 2) / 2))
}

class SubtitleSelectionError extends Error {
  constructor(message: string, readonly unavailable = false) {
    super(message)
  }
}
