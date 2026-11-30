import type { SlotsType, VNodeChild } from 'vue'
import { Button, useReducedMotion } from '@115master/ui'
import { format } from '@115master/utils'
import { defineComponent, nextTick, onBeforeUnmount, shallowRef, watch } from 'vue'
import { I, Icon } from '@/icons'
import { forgetVideoPreviewSource, getVideoPreviewSource, loadVideoPreview, supportsVideoPreview } from './videoPreviewSource'

const HOVER_SOURCE_DELAY_MS = 180
const HOVER_PLAY_DELAY_MS = 380
const START_TIMEOUT_MS = 10_000
const SCRUB_SEEK_INTERVAL_MS = 160

type PreviewMode = 'hover' | 'manual'

interface Session {
  mode: PreviewMode
  pickCode: string
  controller: AbortController
}

type PreviewState
  = | { kind: 'idle' }
    | { kind: 'waiting', timer: ReturnType<typeof setTimeout> }
    | { kind: 'fetching' | 'starting' | 'ready', session: Session }
    | { kind: 'unavailable', mode: PreviewMode }

interface Scrub {
  pointerId: number
  track: HTMLInputElement
  lastSeek: number
  timer: ReturnType<typeof setTimeout> | undefined
}

let stopActivePreview: (() => void) | undefined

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

const FileItemVideoPreview = defineComponent({
  name: 'FileItemVideoPreview',
  props: {
    pickCode: { type: String, required: true },
    filename: { type: String, required: true },
    enabled: Boolean,
    scope: String,
  },
  slots: Object as SlotsType<{ default?: () => VNodeChild }>,
  setup(props, { slots }) {
    const reducedMotion = useReducedMotion()
    const state = shallowRef<PreviewState>({ kind: 'idle' })
    const video = shallowRef<HTMLVideoElement>()
    const cover = shallowRef<HTMLSpanElement>()
    const time = shallowRef(0)
    const duration = shallowRef(0)
    let scrub: Scrub | undefined

    function close(next: PreviewState = { kind: 'idle' }) {
      const current = state.value
      if (current.kind === 'idle' && next.kind === 'idle')
        return

      state.value = next
      if (current.kind === 'waiting')
        clearTimeout(current.timer)
      if (stopActivePreview === close)
        stopActivePreview = undefined
      clearScrub()
      if ('session' in current)
        current.session.controller.abort()
      time.value = 0
      duration.value = 0
    }

    function fail(session: Session) {
      if (session.controller.signal.aborted)
        return
      forgetVideoPreviewSource(session.pickCode)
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
      if (!supportsVideoPreview()) {
        state.value = { kind: 'unavailable', mode }
        return
      }

      stopActivePreview?.()
      stopActivePreview = close
      const session: Session = { mode, pickCode: props.pickCode, controller: new AbortController() }
      const { signal } = session.controller
      state.value = { kind: 'fetching', session }
      const startupTimeout = setTimeout(() => fail(session), START_TIMEOUT_MS)
      signal.addEventListener('abort', () => clearTimeout(startupTimeout), { once: true })
      document.addEventListener('visibilitychange', handleVisibilityChange, { signal })

      try {
        const url = await getVideoPreviewSource(session.pickCode, signal)
        if (!url) {
          fail(session)
          return
        }
        await waitToPlay(playAfter, signal)
        signal.throwIfAborted()
        state.value = { kind: 'starting', session }
        await nextTick()
        signal.throwIfAborted()

        const media = video.value
        if (!media) {
          fail(session)
          return
        }
        media.addEventListener('playing', () => {
          clearTimeout(startupTimeout)
          state.value = { kind: 'ready', session }
        }, { once: true, signal })
        media.addEventListener('error', () => fail(session), { once: true, signal })
        loadVideoPreview({ video: media, url, signal, onError: () => fail(session) })
        if (!signal.aborted)
          await media.play()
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
      if (!scrub && isHoverPreview(state.value))
        close()
    }

    function toggle(event: MouseEvent) {
      stopPropagation(event)
      if ('session' in state.value)
        close()
      else
        void start('manual', performance.now())
    }

    function updateTime() {
      const media = video.value
      if (media && !scrub)
        time.value = media.currentTime
    }

    function updateDuration() {
      const media = video.value
      duration.value = media && Number.isFinite(media.duration) ? media.duration : 0
    }

    function seek(seconds: number) {
      time.value = seconds
      const media = video.value
      if (media && media.currentTime !== seconds)
        media.currentTime = seconds
    }

    function scrubAt(event: PointerEvent, commit = false) {
      const current = scrub
      if (!current || event.pointerId !== current.pointerId)
        return
      const bounds = current.track.getBoundingClientRect()
      if (!bounds.width)
        return
      const fraction = Math.min(1, Math.max(0, (event.clientX - bounds.left) / bounds.width))
      time.value = fraction * duration.value

      const remaining = SCRUB_SEEK_INTERVAL_MS - (performance.now() - current.lastSeek)
      const flush = () => {
        clearTimeout(current.timer)
        current.timer = undefined
        current.lastSeek = performance.now()
        seek(time.value)
      }
      if (commit || remaining <= 0)
        flush()
      else
        current.timer ??= setTimeout(flush, remaining)
    }

    function startScrub(event: PointerEvent) {
      stopPropagation(event)
      const track = event.currentTarget
      if (event.button !== 0 || !event.isPrimary || !(track instanceof HTMLInputElement) || !video.value)
        return
      event.preventDefault()
      track.focus({ preventScroll: true })
      track.setPointerCapture(event.pointerId)
      scrub = { pointerId: event.pointerId, track, lastSeek: -Infinity, timer: undefined }
      video.value.pause()
      scrubAt(event)
    }

    function clearScrub() {
      if (!scrub)
        return
      const { track, pointerId, timer } = scrub
      scrub = undefined
      clearTimeout(timer)
      if (track.hasPointerCapture(pointerId))
        track.releasePointerCapture(pointerId)
    }

    function finishScrub(event: PointerEvent) {
      if (!scrub || event.pointerId !== scrub.pointerId)
        return
      stopPropagation(event)
      if (event.type === 'pointerup')
        scrubAt(event, true)
      else
        seek(time.value)
      clearScrub()

      const bounds = cover.value?.getBoundingClientRect()
      const inside = bounds && event.clientX >= bounds.left && event.clientX <= bounds.right
        && event.clientY >= bounds.top && event.clientY <= bounds.bottom
      if (isHoverPreview(state.value) && !inside)
        close()
      else
        void video.value?.play().catch(() => {})
    }

    function handleSeekInput(event: Event) {
      stopPropagation(event)
      if (!scrub && event.currentTarget instanceof HTMLInputElement) {
        seek(event.currentTarget.valueAsNumber)
        void video.value?.play().catch(() => {})
      }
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
    onBeforeUnmount(() => close())

    return () => {
      const current = state.value
      const ready = current.kind === 'ready'
      const showMedia = ready || current.kind === 'starting'
      const active = 'session' in current
      const manualFailure = current.kind === 'unavailable' && current.mode === 'manual'
      const label = active ? '结束视频快览' : '播放视频快览'
      const elapsed = ready ? format.durationFromSeconds(time.value) : ''
      const total = ready && duration.value > 0 ? format.durationFromSeconds(duration.value) : ''

      return (
        <span
          ref={cover}
          data-video-quick-preview={current.kind}
          class="isolate data-[video-quick-preview=ready]:[&_[data-video-cover-error]]:invisible"
          onPointerenter={enter}
          onPointerleave={leave}
          onPointerdown={() => close()}
        >
          {slots.default?.()}
          {showMedia && (
            <video
              ref={video}
              class={['ui-z-cover pointer-events-none absolute inset-0 size-full bg-black object-contain', !ready && 'invisible']}
              aria-hidden="true"
              muted
              playsinline
              disablePictureInPicture
              disableRemotePlayback
              preload="none"
              onEnded={() => {
                if (!scrub && video.value?.ended)
                  close()
              }}
              onTimeupdate={updateTime}
              onDurationchange={updateDuration}
            />
          )}
          {props.enabled && (
            <span
              class={[
                'ui-surface-overlay ui-z-cover pointer-events-none absolute bottom-2 left-2 inline-flex min-w-0 items-center gap-1 rounded-lg p-0.5',
                active || manualFailure
                  ? 'right-2'
                  : '[@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100 [@media(hover:hover)]:focus-within:opacity-100',
              ]}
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
                class="pointer-events-auto shrink-0 text-current focus-visible:outline-current pointer-coarse:size-11"
                data-video-preview-control=""
                aria-label={`${label}：${props.filename}`}
                title={label}
                onClick={toggle}
              >
                <Icon name={active ? I.CLOSE : I.PLAY} size="xs" aria-hidden="true" />
              </Button>
              {active && !ready && <span role="status" class="text-xs">正在加载快览</span>}
              {manualFailure && <span role="status" class="text-xs">快览暂不可用</span>}
              {ready && (
                <span class="flex min-w-0 flex-1 flex-wrap items-center gap-x-1">
                  <span class="text-xs leading-tight tabular-nums" aria-hidden="true">
                    {total ? `${elapsed} / ${total}` : elapsed}
                  </span>
                  {total && (
                    <input
                      type="range"
                      class="pointer-events-auto h-6 min-w-[min(3rem,100%)] flex-1 cursor-pointer touch-none accent-current focus-visible:outline-current pointer-coarse:h-9"
                      aria-label={`快览进度：${props.filename}`}
                      aria-valuetext={`${elapsed} / ${total}`}
                      min={0}
                      max={duration.value}
                      step="any"
                      value={time.value}
                      onInput={handleSeekInput}
                      onPointerdown={startScrub}
                      onPointermove={event => scrubAt(event)}
                      onPointerup={finishScrub}
                      onPointercancel={finishScrub}
                      onLostpointercapture={finishScrub}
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
