import type { Share } from '@115master/drive115'
import type { Ref } from 'vue'
import type { FileItemVideoPreviewHandle } from './FileItemVideoPreview'
import { computed, inject, onBeforeUnmount, shallowRef, watch } from 'vue'
import { fileCoverModeKey, fileListScrollingKey } from '@/components/FileList/scrolling'
import { useViewportVisibility } from '@/hooks/useViewportVisibility'
import { getFileItemMediaRuntime } from './mediaRuntime'

type VideoItem = Pick<Share.Entity.FilesItem, 'pc' | 'sha' | 'play_long' | 'n' | 'ico'>

export function useFileItemVideoCover(data: () => VideoItem | undefined, options: {
  active?: () => boolean
  scrolling?: Readonly<Ref<boolean>>
} = {}) {
  const itemRef = shallowRef<HTMLElement>()
  const inViewport = useViewportVisibility(itemRef)
  const active = computed(() => !!data()?.pc && (options.active?.() ?? true))
  const media = getFileItemMediaRuntime()
  const videoCoverResult = data() && media
    ? media.useSmartVideoCover(computed(() => {
        const item = data()
        return {
          pickCode: item?.pc ?? '',
          sha1: item?.sha ?? '',
          duration: item?.play_long ?? 0,
          coverNum: 1,
        }
      }), {
        elementRef: itemRef,
        visibility: inViewport,
        mode: inject(fileCoverModeKey, undefined),
        additionalVisible: active,
        scrolling: options.scrolling ?? inject(fileListScrollingKey, undefined),
        reuseWhileScrolling: true,
      })
    : null

  const cover = videoCoverResult?.videoCover
  const hasVideoCover = computed(() => !!data()?.pc && !!cover?.isReady && cover.state.length > 0)
  const isVideoCoverLoading = computed(() => !!data()?.pc && !!cover && !cover.isReady && !cover.error)
  function retry() {
    if (active.value)
      return videoCoverResult?.retry()
  }
  const videoCoverProps = computed(() => ({
    videoCover: hasVideoCover.value ? cover?.state[0] : undefined,
    videoCoverLoading: isVideoCoverLoading.value,
    videoCoverError: cover?.error,
    onVideoCoverRetry: videoCoverResult ? retry : undefined,
  }))

  return { itemRef, inViewport, hasVideoCover, videoCoverProps }
}

const VIDEO_INTENT_DELAY = 100
type IntentType = 'pointer' | 'focus'

export function useFileItemVideoPreview(options: {
  data: () => VideoItem | undefined
  card: () => boolean
  gallery?: () => boolean
  enabled: () => boolean
  selecting: () => boolean
  menuOpen: () => boolean
  scope: () => string | undefined
  visible: () => boolean
}) {
  const scrolling = inject(fileListScrollingKey, undefined)
  const preview = shallowRef<FileItemVideoPreviewHandle>()
  const hovered = shallowRef(false)
  const hideActions = computed(() => options.card() && preview.value?.active === true)
  /** 滚动时不增删整屏的快览控件，停下再根据最新可见性更新。 */
  const controls = computed<boolean>((previous) => {
    if (!options.enabled() || options.selecting() || options.menuOpen() || !options.data()?.pc)
      return false
    return scrolling?.value ? !!previous : options.visible()
  })
  const canPrefetch = computed(() => controls.value && !scrolling?.value)
  const previewProps = computed(() => {
    const item = options.data()
    if ((!options.card() && !options.gallery?.()) || !item?.pc)
      return
    return {
      pickCode: item.pc,
      filename: item.n,
      duration: item.play_long,
      enabled: controls.value,
      hovered: hovered.value,
      scope: options.scope(),
    }
  })
  let intent: { type: IntentType, timer: ReturnType<typeof setTimeout> } | undefined

  function cancelIntent(type?: IntentType) {
    if (intent && (!type || intent.type === type)) {
      clearTimeout(intent.timer)
      intent = undefined
    }
  }

  function armIntent(type: IntentType) {
    if (options.gallery?.() || !canPrefetch.value || document.hidden || intent?.type === type)
      return
    cancelIntent()
    const timer = setTimeout(() => {
      const item = options.data()
      if (item && canPrefetch.value && !document.hidden)
        getFileItemMediaRuntime()?.prepareVideoIntent(item, 'hover')
    }, VIDEO_INTENT_DELAY)
    intent = { type, timer }
  }

  watch([canPrefetch, () => options.data()?.pc, options.scope], () => cancelIntent(), { flush: 'sync' })
  onBeforeUnmount(() => cancelIntent())

  const pointerEvents = {
    onPointerenter(event: PointerEvent) {
      if (options.card() && canPrefetch.value && !event.buttons && event.pointerType !== 'touch')
        hovered.value = true
    },
    onPointerover(event: PointerEvent) {
      if (event.pointerType === 'touch' || event.buttons)
        return
      if (event.target instanceof Element && event.target.closest('button:not([data-video-open]), input, label, [data-file-tag], [data-video-preview-timeline]'))
        cancelIntent('pointer')
      else
        armIntent('pointer')
    },
    onPointerdown: () => cancelIntent(),
    onPointerleave(event: PointerEvent) {
      hovered.value = false
      cancelIntent('pointer')
      preview.value?.leave(event)
    },
  }

  const openEvents = {
    'data-video-open': '',
    onFocus(event: FocusEvent) {
      if (event.target instanceof Element && event.target.matches(':focus-visible'))
        armIntent('focus')
    },
    onBlur() {
      cancelIntent('focus')
    },
  }

  return { preview, previewProps, hideActions, pointerEvents, openEvents, cancelIntent }
}
