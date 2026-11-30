import type { SlotsType, VNodeChild } from 'vue'
import { Button, useReducedMotion } from '@115master/ui'
import { format } from '@115master/utils'
import { defineComponent, nextTick, onBeforeUnmount, shallowRef, watch } from 'vue'
import { I, Icon } from '@/icons'
import { forgetVideoPreviewSource, getVideoPreviewSource, loadVideoPreview, supportsVideoPreview } from './videoPreviewSource'

const HOVER_SOURCE_DELAY_MS = 250
const HOVER_PLAY_DELAY_MS = 550
const START_TIMEOUT_MS = 10_000
const SCRUB_SEEK_INTERVAL_MS = 160
const previewButton = 'ui-surface-overlay absolute pointer-events-auto focus-visible:outline-current pointer-coarse:size-11'
const timeBadge = 'ui-surface-overlay pointer-events-none absolute rounded-sm px-1.5 py-0.5 text-xs leading-tight tabular-nums'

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
    openAt: (_seconds: number) => true,
  },
  slots: Object as SlotsType<{ default?: () => VNodeChild }>,
  setup(props, { emit, slots }) {
    const reducedMotion = useReducedMotion()
    const state = shallowRef<PreviewState>({ kind: 'idle' })
    const video = shallowRef<HTMLVideoElement>()
    const cover = shallowRef<HTMLSpanElement>()
    const time = shallowRef(0)
    const duration = shallowRef(0)
    const targetTime = shallowRef<number>()
    const audible = shallowRef(false)
    let scrub: Scrub | undefined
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
      clearScrub()
      if ('session' in current)
        current.session.controller.abort()
      time.value = 0
      duration.value = 0
      targetTime.value = undefined
      audible.value = false
      positionChosen = false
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

    function openAtPreviewPosition(event: MouseEvent) {
      if (!positionChosen || state.value.kind !== 'ready' || !props.enabled
        || event.defaultPrevented || event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) {
        return
      }
      if (event.target instanceof Element && event.target.closest('a, button, input, label'))
        return
      const seconds = video.value?.currentTime
      if (seconds === undefined || !Number.isFinite(seconds))
        return
      event.preventDefault()
      emit('openAt', Math.floor(seconds))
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

    function timeAt(track: HTMLInputElement, event: PointerEvent) {
      const bounds = track.getBoundingClientRect()
      if (!bounds.width)
        return time.value
      const fraction = Math.min(1, Math.max(0, (event.clientX - bounds.left) / bounds.width))
      return fraction * duration.value
    }

    function scrubAt(current: Scrub, seconds: number, commit = false) {
      time.value = seconds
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

    function moveOnTimeline(event: PointerEvent) {
      if (!(event.currentTarget instanceof HTMLInputElement))
        return
      if (scrub && event.pointerId !== scrub.pointerId)
        return
      if (!scrub && (event.pointerType === 'touch' || event.buttons))
        return
      const seconds = timeAt(event.currentTarget, event)
      targetTime.value = seconds
      if (scrub)
        scrubAt(scrub, seconds)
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
      const seconds = timeAt(track, event)
      targetTime.value = seconds
      scrubAt(scrub, seconds)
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
      const current = scrub
      if (!current || event.pointerId !== current.pointerId)
        return
      stopPropagation(event)
      if (event.type === 'pointerup') {
        const seconds = timeAt(current.track, event)
        scrubAt(current, seconds, true)
        positionChosen = true
        targetTime.value = event.pointerType !== 'touch' && containsPointer(current.track.getBoundingClientRect(), event)
          ? seconds
          : undefined
      }
      else {
        seek(time.value)
        targetTime.value = undefined
      }
      clearScrub()

      const bounds = cover.value?.getBoundingClientRect()
      if (isHoverPreview(state.value) && (!bounds || !containsPointer(bounds, event)))
        close()
      else
        void video.value?.play().catch(() => {})
    }

    function handleSeekInput(event: Event) {
      stopPropagation(event)
      if (!scrub && event.currentTarget instanceof HTMLInputElement) {
        seek(event.currentTarget.valueAsNumber)
        positionChosen = true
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
      const manual = active ? current.session.mode === 'manual' : current.kind === 'unavailable' && current.mode === 'manual'
      const label = active ? '结束视频快览' : '播放视频快览'
      const hasTimeline = ready && duration.value > 0
      const fraction = hasTimeline ? Math.min(1, time.value / duration.value) : 0
      const target = targetTime.value

      return (
        <span
          ref={cover}
          data-video-quick-preview={current.kind}
          class={[
            'isolate data-[video-quick-preview=ready]:[&_[data-video-cover-error]]:invisible',
            props.enabled && '[&_[data-video-cover]>img]:scale-100',
          ]}
          onClick={openAtPreviewPosition}
          onPointerenter={enter}
          onPointerleave={leave}
          onPointerdown={() => {
            if (state.value.kind !== 'ready')
              close()
          }}
        >
          {slots.default?.()}
          {showMedia && (
            <video
              ref={video}
              class={['ui-z-cover pointer-events-none absolute inset-0 size-full bg-black object-contain', !ready && 'invisible']}
              aria-hidden="true"
              muted={!audible.value}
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
              {ready && (
                <Button
                  variant="ghost"
                  size="xs"
                  shape="circle"
                  class={[previewButton, 'top-2 right-10 pointer-coarse:right-14']}
                  aria-label="快览声音"
                  aria-pressed={audible.value}
                  title={audible.value ? '关闭快览声音' : '开启快览声音'}
                  onClick={() => { audible.value = !audible.value }}
                >
                  <Icon name={audible.value ? I.VOLUME_UP : I.VOLUME_MUTE} size="xs" aria-hidden="true" />
                </Button>
              )}
              {hasTimeline && (
                <span
                  class={[
                    'group/seek pointer-events-auto absolute inset-x-0 bottom-0 h-7 touch-none text-white pointer-coarse:h-9',
                    'has-[:focus-visible]:outline-2 has-[:focus-visible]:-outline-offset-2 has-[:focus-visible]:outline-current',
                  ]}
                  onPointerleave={() => {
                    if (!scrub)
                      targetTime.value = undefined
                  }}
                >
                  <span aria-hidden="true" class="pointer-events-none absolute inset-0 bg-linear-to-t from-black/50" />
                  <span
                    aria-hidden="true"
                    class={[
                      'pointer-events-none absolute inset-x-0 bg-white/35',
                      target === undefined
                        ? 'bottom-0 h-0.5 group-has-[:focus-visible]/seek:bottom-2 group-has-[:focus-visible]/seek:h-1'
                        : 'bottom-2 h-1',
                    ]}
                  >
                    <span class="bg-primary absolute inset-0 origin-left" style={{ transform: `scaleX(${fraction})` }} />
                    <span
                      class={[
                        'absolute top-1/2 size-2.5 -translate-1/2 rounded-full bg-current',
                        target === undefined && 'invisible group-has-[:focus-visible]/seek:visible',
                      ]}
                      style={{ left: `clamp(0.375rem, ${fraction * 100}%, 100% - 0.375rem)` }}
                    />
                  </span>
                  {target === undefined
                    ? (
                        <span aria-hidden="true" class={[timeBadge, 'right-2 bottom-2']}>
                          {format.durationFromSeconds(Math.ceil(Math.max(0, duration.value - time.value)))}
                        </span>
                      )
                    : (
                        <span
                          aria-hidden="true"
                          data-video-preview-target-time=""
                          class={[timeBadge, 'bottom-7 -translate-x-1/2 pointer-coarse:bottom-9']}
                          style={{ left: `clamp(2rem, ${target / duration.value * 100}%, 100% - 2rem)` }}
                        >
                          {format.durationFromSeconds(target)}
                        </span>
                      )}
                  <input
                    type="range"
                    class="absolute inset-0 size-full cursor-pointer touch-none opacity-0"
                    aria-label={`快览进度：${props.filename}`}
                    aria-valuetext={`${format.durationFromSeconds(time.value)} / ${format.durationFromSeconds(duration.value)}`}
                    min={0}
                    max={duration.value}
                    step="any"
                    value={time.value}
                    onInput={handleSeekInput}
                    onPointerdown={startScrub}
                    onPointerenter={moveOnTimeline}
                    onPointermove={moveOnTimeline}
                    onPointerup={finishScrub}
                    onPointercancel={finishScrub}
                    onLostpointercapture={finishScrub}
                  />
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
