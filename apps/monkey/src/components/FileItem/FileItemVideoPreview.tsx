import type { PlayerDriver } from '@115master/player-drivers'
import type { VideoSource } from '@115master/player-session'
import type { SlotsType, VNodeChild } from 'vue'
import type { PreviewPlayback } from '@/pages/video/data/videoPreviewHandoff'
import { createPlayerDriver, supportsHls, supportsMp4, supportsNativeHls } from '@115master/player-drivers'
import { EVENTS, usePlaybackSession } from '@115master/player-session'
import { Button, useReducedMotion } from '@115master/ui'
import { computed, defineComponent, effectScope, nextTick, onBeforeUnmount, shallowRef, watch } from 'vue'
import { usePlayerPreferences } from '@/hooks/usePlayerPreferences'
import { I, Icon } from '@/icons'
import { videoDriverOptions } from '@/pages/video/driverOptions'
import { appLogger } from '@/utils/logger'
import FileItemVideoPreviewTimeline from './FileItemVideoPreviewTimeline'
import { forgetVideoPreviewSources, getVideoPreviewSources } from './videoPreviewSource'

const HOVER_SOURCE_DELAY_MS = 250
const HOVER_PLAY_DELAY_MS = 550
const START_TIMEOUT_MS = 10_000
const mediaLayer = 'ui-z-cover pointer-events-none absolute inset-0 grid place-items-center overflow-hidden bg-black [container-type:size]'
const previewButton = 'ui-surface-overlay absolute pointer-events-auto focus-visible:outline-current pointer-coarse:size-11'
const timeBadge = 'ui-surface-overlay pointer-events-none absolute rounded-sm px-1.5 py-0.5 text-xs leading-tight tabular-nums'

export interface FileItemVideoPreviewHandle {
  takePlayback: () => PreviewPlayback | undefined
  leave: () => void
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

function waitToPlay(playAfter: number, signal: AbortSignal) {
  const remaining = playAfter - performance.now()
  if (remaining <= 0 || signal.aborted)
    return

  return new Promise<void>((resolve) => {
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', abort)
      resolve()
    }, remaining)
    function abort() {
      clearTimeout(timer)
      resolve()
    }
    signal.addEventListener('abort', abort, { once: true })
  })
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
    filename: { type: String, required: true },
    enabled: Boolean,
    scope: String,
  },
  emits: {
    playbackActiveChange: (_active: boolean) => true,
  },
  slots: Object as SlotsType<{ default?: () => VNodeChild }>,
  setup(props, { emit, expose, slots }) {
    const preferences = usePlayerPreferences()
    const reducedMotion = useReducedMotion()
    const state = shallowRef<PreviewState>({ kind: 'idle' })
    const playbackActive = computed(() => state.value.kind === 'ready' || state.value.kind === 'transferring')
    const core = computed(() => 'session' in state.value ? state.value.session.playback?.playerCore.value : undefined)
    const mediaHost = shallowRef<HTMLSpanElement | null>(null)
    const cover = shallowRef<HTMLSpanElement>()
    const previewHost = shallowRef<HTMLSpanElement>()
    const previewControls = shallowRef<HTMLSpanElement>()
    const muted = shallowRef(true)
    let dragging = false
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
      dragging = false
      if ('session' in current) {
        const playback = current.session.playback
        if (playback) {
          stoppingPreview = playback.dispose().catch(cause => appLogger.error('关闭视频快览失败', cause))
        }
        current.session.controller.abort()
      }
      muted.value = true
      positionChosen = false
    }

    function fail(session: Session) {
      if (session.controller.signal.aborted)
        return
      forgetVideoPreviewSources(session.pickCode)
      close({ kind: 'unavailable', mode: session.mode })
    }

    function handleVisibilityChange() {
      if (document.hidden)
        close()
    }

    async function start(mode: PreviewMode, playAfter: number) {
      close()
      if (!props.enabled || document.hidden || (mode === 'hover' && reducedMotion.value))
        return
      stopActivePreview?.()
      stopActivePreview = close
      const session: Session = { mode, pickCode: props.pickCode, controller: new AbortController() }
      const { signal } = session.controller
      state.value = { kind: 'fetching', session }
      document.addEventListener('visibilitychange', handleVisibilityChange, { signal })

      try {
        const catalog = await getVideoPreviewSources(session.pickCode, signal)
        if (!catalog.list.length) {
          fail(session)
          return
        }
        await waitToPlay(playAfter, signal)
        await stoppingPreview
        signal.throwIfAborted()
        const sources = catalog.list
        state.value = { kind: 'starting', session, sources }
        await nextTick()
        signal.throwIfAborted()
        if (!mediaHost.value) {
          fail(session)
          return
        }

        const scope = effectScope(true)
        const startupTimeout = setTimeout(() => fail(session), START_TIMEOUT_MS)
        signal.addEventListener('abort', () => {
          clearTimeout(startupTimeout)
          scope.stop()
        }, { once: true })
        scope.run(() => {
          const playback = usePlaybackSession({
            mediaId: () => session.pickCode,
            playerElement: mediaHost,
            sources: () => sources,
            sourceError: () => catalog.error,
            startTime: () => 0,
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
              if (event.kind === EVENTS.ENDED && !dragging)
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
            void import('@/pages/video/VideoPage').catch(() => {})
          }, { flush: 'post' })
        })
      }
      catch {
        fail(session)
      }
    }

    function enter(event: PointerEvent) {
      if (!props.enabled || event.pointerType === 'touch' || event.buttons || reducedMotion.value || state.value.kind !== 'idle')
        return
      const playAfter = performance.now() + HOVER_PLAY_DELAY_MS
      const timer = setTimeout(() => void start('hover', playAfter), HOVER_SOURCE_DELAY_MS)
      state.value = { kind: 'waiting', timer }
    }

    function leave() {
      if (!dragging && state.value.kind !== 'transferring' && isHoverPreview(state.value))
        close()
    }

    function toggle(event: MouseEvent) {
      stopPropagation(event)
      if ('session' in state.value)
        close()
      else
        void start('manual', performance.now())
    }

    function takePlayback(): PreviewPlayback | undefined {
      const current = state.value
      if (current.kind !== 'ready' || !props.enabled)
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
        positionChosen,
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
    expose({ takePlayback, leave } satisfies FileItemVideoPreviewHandle)

    function finishDrag(event: PointerEvent) {
      const bounds = cover.value?.getBoundingClientRect()
      if (isHoverPreview(state.value) && (!bounds || !containsPointer(bounds, event)))
        close()
    }

    function handleControlKey(event: KeyboardEvent) {
      if (event.key === 'Escape' && state.value.kind !== 'idle') {
        stopPropagation(event)
        event.preventDefault()
        close()
        cover.value?.querySelector<HTMLButtonElement>('button[data-video-preview-control]')?.focus({ preventScroll: true })
      }
    }

    watch([() => props.enabled, () => props.scope, () => props.pickCode, reducedMotion], ([enabled, scope, pickCode, reduce], [, previousScope, previousPickCode]) => {
      if (!enabled || scope !== previousScope || pickCode !== previousPickCode || (reduce && isHoverPreview(state.value)))
        close()
    }, { flush: 'sync' })
    watch(playbackActive, active => emit('playbackActiveChange', active), { flush: 'sync' })
    onBeforeUnmount(() => close())

    return () => {
      const current = state.value
      const ready = playbackActive.value
      const player = core.value
      const showMedia = ready || current.kind === 'starting'
      const active = 'session' in current
      const manual = active ? current.session.mode === 'manual' : current.kind === 'unavailable' && current.mode === 'manual'
      const label = active ? '结束视频快览' : '播放视频快览'
      return (
        <span
          ref={cover}
          data-video-quick-preview={ready ? 'ready' : current.kind}
          class={[
            'isolate data-[video-quick-preview=ready]:[&_[data-video-cover-error]]:invisible',
            props.enabled && '[&_[data-video-cover]>img]:scale-100',
          ]}
          onPointerenter={enter}
          onPointerleave={() => {
            if (state.value.kind !== 'ready')
              leave()
          }}
          onPointerdown={() => {
            if (state.value.kind !== 'ready')
              close()
          }}
        >
          {slots.default?.()}
          {showMedia && <span ref={mediaHost} class={[mediaLayer, !ready && 'invisible']} aria-hidden="true" />}
          {current.kind === 'ready' && <span ref={previewHost} class="ui-z-cover pointer-events-none absolute inset-0" />}
          {props.enabled && (
            <span
              ref={previewControls}
              class="ui-z-cover pointer-events-none absolute inset-0"
              onClick={stopPropagation}
              onContextmenu={stopPropagation}
              onKeydown={handleControlKey}
              onMousedown={stopPropagation}
              onPointerdown={stopPropagation}
              onDragstart={event => event.preventDefault()}
            >
              <Button
                variant="ghost"
                size="xs"
                shape="circle"
                class={[
                  previewButton,
                  'bottom-7 left-2 pointer-coarse:bottom-9',
                  !manual && !reducedMotion.value && '[@media(hover:hover)]:pointer-events-none [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:focus-visible:pointer-events-auto [@media(hover:hover)]:focus-visible:opacity-100',
                ]}
                data-video-preview-control=""
                aria-label={`${label}：${props.filename}`}
                title={label}
                onClick={toggle}
              >
                <Icon name={active ? I.CLOSE : I.PLAY} size="xs" aria-hidden="true" />
              </Button>
              {manual && !ready && (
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
                  aria-pressed={!muted.value}
                  title={!muted.value ? '关闭快览声音' : '开启快览声音'}
                  onClick={() => player?.setMute(!muted.value)}
                >
                  <Icon name={!muted.value ? I.VOLUME_UP : I.VOLUME_MUTE} size="xs" aria-hidden="true" />
                </Button>
              )}
              {current.kind === 'ready' && cover.value && previewHost.value && previewControls.value && player && Number.isFinite(player.duration) && player.duration > 0 && (
                <FileItemVideoPreviewTimeline
                  pickCode={current.session.pickCode}
                  filename={props.filename}
                  viewport={cover.value}
                  previewHost={previewHost.value}
                  previewControls={previewControls.value}
                  core={player}
                  signal={current.session.controller.signal}
                  sources={current.sources}
                  onDragging={(value) => { dragging = value }}
                  onDragEnd={finishDrag}
                  onPositionChosen={() => { positionChosen = true }}
                />
              )}
            </span>
          )}
        </span>
      )
    }
  },
})

export default FileItemVideoPreview
