import type { PlayerContext } from './usePlayerProvide'
import type { Subtitle } from '@/components/XPlayer/types'
import { computed, onScopeDispose, ref, shallowRef, watch } from 'vue'

/**
 * 字幕
 */
export function useSubtitles(ctx: PlayerContext) {
  /** 当前字幕 */
  const current = ref<Subtitle | null>(null)

  /** 预览与正在使用的字幕分别保存，阅读不改变播放内容。 */
  const previewId = shallowRef<string | null>(null)
  const previewed = computed(() => ctx.rootProps.subtitles.value?.find(item => item.id === previewId.value) ?? null)
  const previewSeeking = shallowRef(false)
  let previewRevision = 0
  let seekRequest: object | undefined

  function openPreview(subtitle: Subtitle) {
    if (previewId.value !== subtitle.id && ctx.rootProps.subtitles.value?.some(item => item.id === subtitle.id)) {
      previewRevision++
      previewId.value = subtitle.id
    }
  }

  function closePreview() {
    previewRevision++
    previewId.value = null
  }

  async function seekPreview(time: number) {
    const subtitle = previewed.value
    const core = ctx.playerCore.value
    if (!subtitle || !core?.canplay || previewSeeking.value
      || !Number.isFinite(core.duration) || core.duration <= 0
      || !Number.isFinite(time) || time < 0) {
      return
    }

    const revision = previewRevision
    const list = ctx.rootProps.subtitles.value
    const sources = ctx.rootProps.sources.value
    const source = ctx.source?.current.value
    const request = {}
    seekRequest = request
    previewSeeking.value = true
    const isCurrent = () => revision === previewRevision
      && previewed.value?.id === subtitle.id
      && core === ctx.playerCore.value
      && list === ctx.rootProps.subtitles.value
      && sources === ctx.rootProps.sources.value
      && source === ctx.source?.current.value

    try {
      applyPreview(subtitle.id)
      await core.seek(Math.max(0, Math.min(time, core.duration)))
    }
    catch (error) {
      if (isCurrent()) {
        core.loadError = error
        ctx.logger.error('字幕跳转失败:', error)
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
    const subtitle = ctx.rootProps.subtitles.value?.find(item => item.id === id)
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
      ctx.rootProps.subtitles.value?.find(s => s.default)
      ?? ctx.rootProps.subtitles.value?.[0]
      ?? null
    )
  })

  /** 当前字幕序号 */
  const currentIndex = computed(() => {
    if (!current.value || !ctx.rootProps.subtitles.value) {
      return null
    }
    const index = ctx.rootProps.subtitles.value.findIndex(
      sub => sub.id === current.value?.id,
    )
    return index !== -1 ? index + 1 : null
  })

  /** 字幕总数 */
  const total = computed(() => {
    return ctx.rootProps.subtitles.value?.length ?? 0
  })

  /** 是否有字幕 */
  const hasSubtitles = computed(() => {
    return total.value > 0
  })

  /** 切换字幕 */
  const change = (subtitle: Subtitle | null, init = false) => {
    if (subtitle) {
      previousSubtitle.value = subtitle
    }
    current.value = subtitle
    if (!init) {
      ctx.controls.wake()
      ctx.rootProps.onSubtitleChange?.(subtitle)
    }
  }

  function applyPreview(id: string) {
    if (previewed.value?.id === id && current.value?.id !== id)
      change(previewed.value)
  }

  /** 导航字幕 */
  const navigate = (direction: 1 | -1) => {
    const subtitles = ctx.rootProps.subtitles.value
    if (!subtitles || subtitles.length === 0) {
      return
    }

    /** 如果当前没有字幕，选择边界字幕（下一个选第一个，上一个选最后一个） */
    if (!current.value) {
      const fallbackIndex = direction === 1 ? 0 : subtitles.length - 1
      change(subtitles[fallbackIndex])
      return
    }

    /** 查找当前字幕的索引 */
    const currentIdx = subtitles.findIndex(sub => sub.id === current.value?.id)
    if (currentIdx === -1) {
      /** 当前字幕不在列表中，选择边界字幕 */
      const fallbackIndex = direction === 1 ? 0 : subtitles.length - 1
      change(subtitles[fallbackIndex])
      return
    }

    /** 计算下一个索引 */
    const nextIdx = currentIdx + direction

    /** 检查边界，如果超出边界则关闭字幕 */
    if (nextIdx >= 0 && nextIdx < subtitles.length) {
      change(subtitles[nextIdx])
    }
    else {
      change(null)
    }
  }

  /** 切换到下一个字幕 */
  const next = () => navigate(1)

  /** 切换到上一个字幕 */
  const prev = () => navigate(-1)

  /** 切换字幕开关 */
  const toggleEnabled = () => {
    if (current.value) {
      change(null)
    }
    else if (previousSubtitle.value) {
      change(previousSubtitle.value)
    }
    else {
      change(defaultSubtitle.value ?? null)
    }
  }

  /** 设置默认字幕 */
  const restoreLastSubtitle = (subtitles: Subtitle[]) => {
    const defaultSubtitle = subtitles.find(s => s.default)
    change(defaultSubtitle ?? null, true)
  }

  // 监听字幕列表变化，设置默认字幕
  watch(() => ctx.rootProps.subtitles.value, (newSubtitles) => {
    closePreview()
    if (newSubtitles) {
      restoreLastSubtitle(newSubtitles)
    }
  })

  watch(() => ctx.rootProps.sources.value, closePreview)

  watch(ctx.playerCore, () => {
    previewRevision++
    seekRequest = undefined
    previewSeeking.value = false
  })

  onScopeDispose(() => {
    previewRevision++
    seekRequest = undefined
    previewSeeking.value = false
  })

  return {
    list: ctx.rootProps.subtitles,
    loading: ctx.rootProps.subtitlesLoading,
    ready: ctx.rootProps.subtitlesReady,
    current,
    previewId,
    previewed,
    previewSeeking,
    openPreview,
    closePreview,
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
