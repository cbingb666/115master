import type { PlayerDriver } from '@115master/player-drivers'
import type { SeekResult, VideoSource } from '@115master/player-session'
import type { PropType, SlotsType, VNodeChild } from 'vue'
import type { PreviewPlayback } from '@/pages/video/data/videoPreviewHandoff'
import { createPlayerDriver, supportsHls, supportsMp4, supportsNativeHls } from '@115master/player-drivers'
import { EVENTS, usePlaybackSession } from '@115master/player-session'
import { Button, useReducedMotion } from '@115master/ui'
import { computed, defineComponent, effectScope, inject, nextTick, onBeforeUnmount, shallowRef, watch } from 'vue'
import { warmVideoPage } from '@/app/routes'
import { fileListScrollingKey } from '@/components/FileList/scrolling'
import { usePlayerPreferences } from '@/hooks/usePlayerPreferences'
import { I, Icon } from '@/icons'
import { invalidateVideoSources, loadVideoSources, loadVideoThumbnailSources } from '@/pages/video/data/useVideoSource'
import { videoDriverOptions } from '@/pages/video/driverOptions'
import { appLogger } from '@/utils/logger'
import FileItemVideoPreviewTimeline from './FileItemVideoPreviewTimeline'
import GalleryTimeline from './GalleryTimeline'

const HOVER_PREVIEW_DELAY_MS = 550
const START_TIMEOUT_MS = 10_000
const mediaLayer = 'ui-z-cover pointer-events-none absolute inset-0 grid place-items-center overflow-hidden bg-black [container-type:size]'
const previewButton = 'ui-surface-overlay absolute pointer-events-auto focus-visible:outline-current pointer-coarse:size-11'
const timeBadge = 'ui-surface-overlay pointer-events-none absolute rounded-sm px-1.5 py-0.5 text-xs leading-tight tabular-nums'

export interface FileItemVideoPreviewHandle {
  readonly active: boolean
  takePlayback: () => PreviewPlayback | undefined
  leave: (event: PointerEvent) => void
}

type PreviewMode = 'hover' | 'manual'

interface Session {
  mode: PreviewMode
  pickCode: string
  controller: AbortController
  playback?: ReturnType<typeof usePlaybackSession<PlayerDriver>>
}

type PreviewState
  = | { kind: 'idle' }
    | { kind: 'waiting', timer: ReturnType<typeof setTimeout> }
    | { kind: 'fetching', session: Session }
    | { kind: 'starting' | 'ready' | 'transferring', session: Session, sources: VideoSource[] }
    | { kind: 'unavailable', mode: PreviewMode }

let stopActivePreview: (() => void) | undefined
let stoppingPreview = Promise.resolve()

function isHoverPreview(state: PreviewState) {
  if ('session' in state)
    return state.session.mode === 'hover'
  return state.kind === 'waiting' || (state.kind === 'unavailable' && state.mode === 'hover')
}

function stopPropagation(event: Event) {
  event.stopPropagation()
}

function containsPointer(bounds: DOMRect, event: PointerEvent) {
  return event.clientX >= bounds.left && event.clientX <= bounds.right
    && event.clientY >= bounds.top && event.clientY <= bounds.bottom
}

const FileItemVideoPreview = defineComponent({
  name: 'FileItemVideoPreview',
  props: {
    pickCode: { type: String, required: true },
    fileId: String,
    filename: { type: String, required: true },
    duration: Number,
    enabled: Boolean,
    hovered: Boolean,
    gallery: Boolean,
    allowHover: Boolean,
    onPreviewChange: Function as PropType<(mode?: PreviewMode) => void>,
    scope: String,
  },
  slots: Object as SlotsType<{ default?: () => VNodeChild }>,
  setup(props, { expose, slots }) {
    const preferences = usePlayerPreferences()
    const reducedMotion = useReducedMotion()
    const scrolling = inject(fileListScrollingKey, undefined)
    const interactive = computed(() => props.enabled && !scrolling?.value)
    const state = shallowRef<PreviewState>({ kind: 'idle' })
    const playbackActive = computed(() => state.value.kind === 'ready' || state.value.kind === 'transferring')
    const core = computed(() => 'session' in state.value ? state.value.session.playback?.playerCore.value : undefined)
    const duration = computed(() => {
      const precise = core.value?.duration
      if (precise !== undefined && Number.isFinite(precise) && precise > 0)
        return precise
      const estimate = props.duration ?? 0
      return Number.isFinite(estimate) && estimate > 0 ? estimate : 0
    })
    const mediaHost = shallowRef<HTMLSpanElement | null>(null)
    const cover = shallowRef<HTMLSpanElement>()
    const previewHost = shallowRef<HTMLSpanElement>()
    const muted = shallowRef(true)
    const coverHovered = shallowRef(false)
    const controlFocused = shallowRef(false)
    const entryPointer = shallowRef<PointerEvent>()
    const positionPending = shallowRef(false)
    let closeAfterSeek = false
    let positionChosen = false

    function close(next: PreviewState = { kind: 'idle' }) {
      const current = state.value
      if (current.kind === 'idle' && next.kind === 'idle')
        return

      state.value = next
      if (current.kind === 'waiting')
        clearTimeout(current.timer)
      if (stopActivePreview === close)
        stopActivePreview = undefined
      closeAfterSeek = false
      if ('session' in current) {
        const playback = current.session.playback
        if (playback) {
          stoppingPreview = playback.dispose().catch(cause => appLogger.error('关闭视频快览失败', cause))
        }
        current.session.controller.abort()
        props.onPreviewChange?.()
      }
      muted.value = true
      positionChosen = false
    }

    function fail(session: Session) {
      if (session.controller.signal.aborted)
        return
      invalidateVideoSources(session.pickCode)
      close({ kind: 'unavailable', mode: session.mode })
    }

    function handleVisibilityChange() {
      if (document.hidden)
        close()
    }

    async function start(mode: PreviewMode, seconds?: number): Promise<boolean> {
      close()
      if (!interactive.value || document.hidden || (mode === 'hover' && reducedMotion.value))
        return false
      stopActivePreview?.()
      stopActivePreview = close
      const session: Session = { mode, pickCode: props.pickCode, controller: new AbortController() }
      const { signal } = session.controller
      const focusedPlayButton = cover.value?.querySelector('button[data-video-preview-control]:focus')
      focusedPlayButton?.parentElement?.focus({ preventScroll: true })
      state.value = { kind: 'fetching', session }
      positionChosen = seconds !== undefined
      document.addEventListener('visibilitychange', handleVisibilityChange, { signal })
      props.onPreviewChange?.(mode)
      if (props.gallery)
        document.addEventListener('keydown', handleControlKey, { signal })
      const card = props.gallery ? cover.value : cover.value?.closest('[data-view-type="card"]') ?? cover.value
      if (card) {
        document.addEventListener('pointerdown', (event) => {
          if ((props.gallery || event.pointerType === 'touch') && state.value.kind !== 'transferring' && !event.composedPath().includes(card))
            close()
        }, { capture: true, signal })
      }

      try {
        const catalog = props.gallery
          ? { list: await loadVideoThumbnailSources(session.pickCode, signal), error: undefined }
          : await loadVideoSources(session.pickCode, signal, mode === 'hover' ? 'preview' : 'playback', props.fileId)
        if (!catalog.list.length) {
          fail(session)
          return false
        }
        await stoppingPreview
        signal.throwIfAborted()
        const sources = catalog.list
        state.value = { kind: 'starting', session, sources }
        await nextTick()
        signal.throwIfAborted()
        if (!mediaHost.value) {
          fail(session)
          return false
        }

        return await new Promise<boolean>((resolve) => {
          const scope = effectScope(true)
          const startupTimeout = setTimeout(() => fail(session), START_TIMEOUT_MS)
          signal.addEventListener('abort', () => {
            clearTimeout(startupTimeout)
            scope.stop()
            resolve(false)
          }, { once: true })
          scope.run(() => {
            const playback = usePlaybackSession({
              mediaId: () => session.pickCode,
              playerElement: mediaHost,
              sources: () => sources,
              sourceError: () => catalog.error,
              startTime: () => seconds ?? 0,
              preferredCore: () => preferences.value.preferredCore,
              preferences: {
                muted,
                volume: shallowRef(100),
                autoPlay: shallowRef(true),
                playbackRate: shallowRef(1),
                quality: computed(() => preferences.value.quality),
              },
              support: { supportsHls, supportsMp4, supportsNativeHls },
              createDriver: (type, environment, { reducedMp4Buffer }) => createPlayerDriver(
                type,
                { ...environment, ...videoDriverOptions },
                { preview: true, reducedMp4Buffer },
              ),
              onEvent(event) {
                if (event.kind === EVENTS.ENDED && !positionPending.value)
                  close()
              },
            })
            session.playback = playback
            watch(playback.fatalError, (error) => {
              if (error)
                fail(session)
            })
            watch(() => {
              const player = playback.playerCore.value
              return player && !player.paused && player.canplay && player.getRenderElement()
            }, (renderer) => {
              if (!renderer || state.value.kind !== 'starting')
                return
              clearTimeout(startupTimeout)
              state.value = { kind: 'ready', session, sources }
              if (props.gallery) {
                if (focusedPlayButton && controlFocused.value)
                  void nextTick(() => cover.value?.querySelector<HTMLButtonElement>('[data-gallery-control="sound"]')?.focus({ preventScroll: true }))
              }
              else {
                warmVideoPage()
              }
              resolve(true)
            }, { flush: 'post' })
          })
        })
      }
      catch {
        fail(session)
        return false
      }
    }

    function armHover(event: PointerEvent) {
      if (props.gallery && (!props.allowHover || !window.matchMedia('(hover: hover) and (pointer: fine)').matches))
        return
      if (!interactive.value || event.pointerType === 'touch' || event.buttons || reducedMotion.value || state.value.kind !== 'idle')
        return
      const timer = setTimeout(() => void start('hover'), HOVER_PREVIEW_DELAY_MS)
      state.value = { kind: 'waiting', timer }
    }

    function enter(event: PointerEvent) {
      if (!interactive.value || event.pointerType === 'touch' || event.buttons)
        return
      closeAfterSeek = false
      coverHovered.value = true
      if (!(event.target instanceof Element && event.target.closest('[data-video-preview-timeline]')))
        armHover(event)
    }

    function cancelWaiting() {
      if (state.value.kind === 'waiting')
        close()
    }

    function enterTimeline(event: PointerEvent) {
      if (!interactive.value || event.pointerType === 'touch' || event.buttons)
        return
      entryPointer.value = event
      cancelWaiting()
    }

    function leaveTimeline(event: PointerEvent) {
      entryPointer.value = undefined
      const bounds = cover.value?.getBoundingClientRect()
      if (bounds && containsPointer(bounds, event))
        armHover(event)
    }

    function leave(event?: PointerEvent) {
      if (event?.pointerType === 'touch' || state.value.kind === 'transferring')
        return
      if (positionPending.value)
        closeAfterSeek = true
      else
        close()
    }

    async function seek(seconds: number): Promise<SeekResult> {
      if (!interactive.value || state.value.kind === 'transferring')
        return 'cancelled'
      const player = state.value.kind === 'ready' ? core.value : undefined
      if (player) {
        positionChosen = true
        return player.seek(seconds)
      }
      return await start('manual', seconds) ? 'completed' : 'cancelled'
    }

    function takePlayback(): PreviewPlayback | undefined {
      const current = state.value
      if (current.kind !== 'ready' || !interactive.value)
        return
      const { session } = current
      const player = core.value
      const renderer = player?.getRenderElement()
      const seconds = renderer instanceof HTMLVideoElement ? renderer.currentTime : player?.currentTime
      if (seconds === undefined || !Number.isFinite(seconds))
        return
      const playback = session.playback?.releasePlayback()
      if (!playback)
        return

      state.value = { ...current, kind: 'transferring' }
      return {
        pickCode: session.pickCode,
        seconds,
        positionChosen: props.gallery || positionChosen,
        sources: current.sources,
        playback: {
          take(mediaId, sources) {
            const ready = playback.take(mediaId, sources)
            closeTransfer()
            return ready
          },
          dispose() {
            playback.dispose()
            closeTransfer()
          },
        },
      }

      function closeTransfer() {
        if (state.value.kind === 'transferring' && state.value.session === session)
          close()
      }
    }
    expose({
      get active() { return playbackActive.value || entryPointer.value !== undefined },
      takePlayback,
      leave,
    } satisfies FileItemVideoPreviewHandle)

    function finishDrag(event: PointerEvent) {
      const bounds = cover.value?.getBoundingClientRect()
      if (!bounds || !containsPointer(bounds, event))
        leave(event)
    }

    function updatePositionPending(pending: boolean) {
      positionPending.value = pending
      if (pending) {
        cancelWaiting()
      }
      else if (closeAfterSeek) {
        closeAfterSeek = false
        leave()
      }
    }

    async function handleControlKey(event: KeyboardEvent) {
      if (event.key !== 'Escape' || state.value.kind === 'idle')
        return
      stopPropagation(event)
      event.preventDefault()
      close()
      await nextTick()
      cover.value?.querySelector<HTMLButtonElement>('button[data-video-preview-control]')?.focus({ preventScroll: true })
    }

    watch([interactive, () => props.scope, () => props.pickCode, () => props.fileId, reducedMotion], ([enabled, scope, pickCode, fileId, reduce], [, previousScope, previousPickCode, previousId]) => {
      if (!enabled || scope !== previousScope || pickCode !== previousPickCode || fileId !== previousId) {
        positionPending.value = false
        entryPointer.value = undefined
        controlFocused.value = false
        coverHovered.value = false
        close()
      }
      else if (reduce && isHoverPreview(state.value)) {
        close()
      }
    }, { flush: 'sync' })
    watch(() => props.allowHover, (allowed) => {
      if (props.gallery && !allowed && isHoverPreview(state.value))
        close()
    }, { flush: 'sync' })
    watch(() => props.hovered, (hovered) => {
      if (hovered)
        closeAfterSeek = false
    }, { flush: 'sync' })
    onBeforeUnmount(() => close())

    return () => {
      const current = state.value
      const ready = playbackActive.value
      const player = core.value
      const showMedia = ready || current.kind === 'starting'
      const active = 'session' in current
      const manual = active ? current.session.mode === 'manual' : current.kind === 'unavailable' && current.mode === 'manual'
      const showTimeline = (props.hovered || coverHovered.value || controlFocused.value || entryPointer.value !== undefined || ready || positionPending.value) && interactive.value
      return (
        <span
          ref={cover}
          data-video-quick-preview={ready ? 'ready' : current.kind}
          class={[
            'isolate data-[video-quick-preview=ready]:[&_[data-video-cover-error]]:invisible',
            props.enabled && '[&_[data-video-cover]>img]:scale-100',
          ]}
          onPointerenter={enter}
          onPointerleave={(event) => {
            coverHovered.value = false
            if (props.gallery)
              cancelWaiting()
            else if (state.value.kind !== 'ready' && isHoverPreview(state.value))
              leave(event)
          }}
          onPointerdown={() => {
            if (state.value.kind !== 'ready')
              close()
          }}
        >
          {slots.default?.()}
          {showMedia && <span ref={mediaHost} class={[mediaLayer, !ready && 'invisible']} aria-hidden="true" />}
          {!props.gallery && duration.value > 0 && showTimeline && (
            <span ref={previewHost} class="ui-z-cover pointer-events-none absolute inset-0" />
          )}
          {props.enabled && (
            <span
              class="file-preview-controls ui-z-cover pointer-events-none absolute inset-0"
              tabindex={-1}
              onClick={stopPropagation}
              onContextmenu={stopPropagation}
              onKeydown={handleControlKey}
              onFocusin={() => { controlFocused.value = true }}
              onFocusout={(event) => {
                if (event.currentTarget instanceof HTMLElement && event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget))
                  return
                controlFocused.value = false
              }}
              onMousedown={stopPropagation}
              onPointerdown={stopPropagation}
              onDragstart={event => event.preventDefault()}
            >
              {!active && (
                <Button
                  variant="ghost"
                  size="xs"
                  shape="circle"
                  class={[
                    previewButton,
                    'bottom-7 left-2 pointer-coarse:bottom-9',
                    !props.gallery && !manual && !reducedMotion.value && '[@media(hover:hover)]:pointer-events-none [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:focus-visible:pointer-events-auto [@media(hover:hover)]:focus-visible:opacity-100',
                  ]}
                  data-video-preview-control=""
                  data-gallery-control={props.gallery ? 'play' : undefined}
                  aria-label={`播放视频快览：${props.filename}`}
                  title="播放视频快览"
                  onClick={() => void start('manual')}
                >
                  <Icon name={I.PLAY} size="xs" aria-hidden="true" />
                </Button>
              )}
              {(manual || (props.gallery && current.kind === 'unavailable')) && !ready && (!positionPending.value || current.kind === 'unavailable') && (
                <span role="status" class={[timeBadge, 'bottom-8 left-10 pointer-coarse:bottom-12 pointer-coarse:left-14']}>
                  {active ? '正在加载快览' : '快览暂不可用'}
                </span>
              )}
              {current.kind === 'ready' && (
                <Button
                  variant="ghost"
                  size="xs"
                  shape="circle"
                  class={[previewButton, 'top-2 right-2']}
                  aria-label="快览声音"
                  data-gallery-control={props.gallery ? 'sound' : undefined}
                  aria-pressed={!muted.value}
                  title={!muted.value ? '关闭快览声音' : '开启快览声音'}
                  onClick={() => player?.setMute(!muted.value)}
                >
                  <Icon name={!muted.value ? I.VOLUME_UP : I.VOLUME_MUTE} size="xs" aria-hidden="true" />
                </Button>
              )}
              {props.gallery && ready && player && duration.value > 0 && (
                <GalleryTimeline
                  duration={duration.value}
                  elapsed={player.currentTime}
                  filename={props.filename}
                  onSeek={seconds => void seek(seconds).catch(error => appLogger.warn('视频快览跳转失败', error))}
                />
              )}
              {!props.gallery && duration.value > 0 && (
                <span
                  class={['group/seek absolute inset-x-0 bottom-0 h-7 touch-none text-white pointer-coarse:h-9', showTimeline ? 'pointer-events-auto' : '[@media(hover:hover)]:pointer-events-auto']}
                  data-video-preview-timeline=""
                  onPointerenter={enterTimeline}
                  onPointerleave={leaveTimeline}
                >
                  {showTimeline && (
                    <FileItemVideoPreviewTimeline
                      key={JSON.stringify([props.scope, props.pickCode])}
                      pickCode={props.pickCode}
                      filename={props.filename}
                      duration={duration.value}
                      previewHost={previewHost.value}
                      entryPointer={entryPointer.value}
                      core={current.kind === 'ready' ? player : undefined}
                      sources={current.kind === 'ready' || current.kind === 'starting' ? current.sources : undefined}
                      onSeek={seek}
                      onPositionPendingChange={updatePositionPending}
                      onDragEnd={finishDrag}
                    />
                  )}
                </span>
              )}
            </span>
          )}
        </span>
      )
    }
  },
})

export default FileItemVideoPreview
