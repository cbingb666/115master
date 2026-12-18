import { format, number } from '@115master/utils'
import { useResizeObserver } from '@vueuse/core'
import { computed, defineComponent, onScopeDispose, shallowRef, watch } from 'vue'
import { usePlayerContext } from '../../hooks/usePlayerProvide'
import styles from './SeekHint.module.css'

/** 与 TimelinePreview 保持一致的视口左右夹紧安全边距。 */
export const SEEK_HINT_EDGE_GAP = 12
/** 沉浸态 4px 细进度条 + 8px 间距，28px 胶囊顶边落于 40px（距默认 48px 字幕留 8px 净空）。 */
const IMMERSIVE_BOTTOM_OFFSET = 12
/** 展开态 8px 主进度条上方的呼吸间距。 */
const CONTROLS_TRACK_GAP = 10
const MAIN_TRACK_HEIGHT = 8

export function computeSeekHintLeft(params: {
  viewportWidth: number
  trackLeft: number
  trackWidth: number
  fraction: number
  pillWidth: number
  edgeGap?: number
}): number {
  const gap = params.edgeGap ?? SEEK_HINT_EDGE_GAP
  const clampedFraction = Number.isFinite(params.fraction)
    ? number.boundary(params.fraction, 0, 1)
    : 0
  const centerX = params.trackLeft + params.trackWidth * clampedFraction
  const min = gap
  const max = Math.max(min, params.viewportWidth - gap - params.pillWidth)
  return number.boundary(centerX - params.pillWidth / 2, min, max)
}

export default defineComponent({
  name: 'SeekHint',
  setup() {
    const { controls, pictureInPicture, playerCore, progressBar, refs, rootProps, seekFeedback } = usePlayerContext()
    const pillRef = shallowRef<HTMLDivElement | null>(null)
    const left = shallowRef(SEEK_HINT_EDGE_GAP)
    const bottom = shallowRef(IMMERSIVE_BOTTOM_OFFSET)
    const snap = shallowRef(true)
    let snapFrame: number | undefined
    let measureFrame: number | undefined

    const viewport = computed(() =>
      refs.rootRef.value?.querySelector<HTMLElement>('[data-app-player-viewport]') ?? refs.rootRef.value,
    )

    const suppressed = computed(() => Boolean(
      rootProps.controlsDisabled
      || pictureInPicture.isPip.value
      || (controls.visible.value && (progressBar.isPreviewVisible.value || progressBar.isDragging.value)),
    ))

    const feedback = computed(() => suppressed.value ? null : seekFeedback.message.value)

    const value = computed(() => {
      const current = feedback.value
      if (!current)
        return 0
      return current.kind === 'rate' ? current.rate : Number(current.seconds.toFixed(1))
    })

    const primaryText = computed(() => {
      const current = feedback.value
      if (!current)
        return ''
      if (current.kind === 'rate')
        return `${value.value}× 倍速`
      return `${current.direction === 'forward' ? '快进' : '快退'} ${value.value} 秒`
    })

    const duration = computed(() => {
      const total = playerCore.value?.duration ?? 0
      return Number.isFinite(total) && total > 0 ? total : 0
    })

    const currentTime = computed(() => {
      const elapsed = playerCore.value?.currentTime ?? 0
      return Number.isFinite(elapsed) ? Math.max(0, elapsed) : 0
    })

    const timeText = computed(() => duration.value > 0 ? format.durationFromSeconds(currentTime.value) : '')

    const fraction = computed(() => {
      const progress = progressBar.displayedProgress.value / 100
      if (Number.isFinite(progress))
        return number.boundary(progress, 0, 1)
      return duration.value > 0 ? number.boundary(currentTime.value / duration.value, 0, 1) : 0
    })

    const announcement = computed(() => {
      const current = feedback.value
      if (!current)
        return ''
      if (current.kind === 'rate')
        return `快速播放 ${value.value} 倍`
      return timeText.value ? `${primaryText.value}，当前 ${timeText.value}` : primaryText.value
    })

    function cancelSnapFrame() {
      if (snapFrame !== undefined) {
        cancelAnimationFrame(snapFrame)
        snapFrame = undefined
      }
    }

    function cancelFrames() {
      cancelSnapFrame()
      if (measureFrame !== undefined) {
        cancelAnimationFrame(measureFrame)
        measureFrame = undefined
      }
    }

    function measureTrack(playerRect: DOMRect) {
      const wrapper = controls.visible.value ? progressBar.progressBarWrapperRef.value : null
      const wrapperRect = wrapper?.getBoundingClientRect()
      if (!wrapper || !wrapperRect || wrapperRect.width <= 0)
        return { trackLeft: 0, trackWidth: playerRect.width, bottom: IMMERSIVE_BOTTOM_OFFSET }

      const trackBar = wrapper.querySelector<HTMLElement>('[data-app-player-progress-value]')?.parentElement
      const barTop = trackBar
        ? trackBar.getBoundingClientRect().top
        : wrapperRect.top + (wrapperRect.height - MAIN_TRACK_HEIGHT) / 2
      return {
        trackLeft: wrapperRect.left - playerRect.left,
        trackWidth: wrapperRect.width,
        bottom: Math.max(IMMERSIVE_BOTTOM_OFFSET, Math.round(playerRect.bottom - barTop) + CONTROLS_TRACK_GAP),
      }
    }

    function updatePosition() {
      const player = viewport.value
      const pill = pillRef.value
      if (!player || !pill)
        return

      const playerRect = player.getBoundingClientRect()
      if (playerRect.width <= 0)
        return

      const track = measureTrack(playerRect)
      const pillWidth = pill.offsetWidth || pill.getBoundingClientRect().width
      left.value = computeSeekHintLeft({
        viewportWidth: playerRect.width,
        trackLeft: track.trackLeft,
        trackWidth: track.trackWidth,
        fraction: fraction.value,
        pillWidth,
      })
      bottom.value = track.bottom
    }

    function schedulePosition() {
      if (measureFrame !== undefined)
        return
      measureFrame = requestAnimationFrame(() => {
        measureFrame = undefined
        updatePosition()
      })
    }

    useResizeObserver(
      computed(() => [viewport.value, progressBar.progressBarWrapperRef.value, pillRef.value]),
      schedulePosition,
      { box: 'border-box' },
    )

    // 隐藏态首次弹出时直接落位（双帧后再解除 snap），避免首帧从上次残留的 X/Y 位置跨屏飞移；仅在已可见期间启用平滑跟随。
    watch(
      () => feedback.value !== null,
      (visible, previous) => {
        if (visible && !previous) {
          cancelSnapFrame()
          snap.value = true
          updatePosition()
          snapFrame = requestAnimationFrame(() => {
            snapFrame = requestAnimationFrame(() => {
              snapFrame = undefined
              snap.value = false
            })
          })
        }
        else if (!visible) {
          cancelSnapFrame()
          snap.value = true
        }
      },
      { flush: 'post', immediate: true },
    )

    watch(
      [
        fraction,
        primaryText,
        timeText,
        () => controls.visible.value,
        () => progressBar.progressBarWrapperRef.value,
        () => feedback.value?.sequence,
      ],
      () => {
        if (feedback.value)
          updatePosition()
      },
      { flush: 'post' },
    )

    onScopeDispose(cancelFrames)

    return () => {
      const current = feedback.value
      const wave = current?.kind === 'seek' && current.pulse > 0
      return (
        <div class="ui-z-elevated [container-type:inline-size] pointer-events-none absolute inset-0 overflow-hidden">
          <span class="sr-only" role="status" aria-live="polite" aria-atomic="true">
            {announcement.value}
          </span>
          {current && (
            <div
              key={current.sequence}
              class={styles['seek-hint-anchor']}
              style={{
                bottom: `${bottom.value}px`,
                transform: `translate3d(${left.value}px, 0, 0)`,
              }}
              data-snap={String(snap.value)}
            >
              <div
                ref={pillRef}
                data-app-player-seek-hint=""
                data-kind={current.kind}
                data-direction={current.direction}
                data-fading={String(current.fading)}
                aria-hidden="true"
                class={[
                  styles['seek-hint-pill'],
                  'inline-flex h-7 max-w-[calc(100cqi-1.5rem)] items-center gap-1.5 rounded-full px-2.5 text-xs leading-none font-semibold whitespace-nowrap select-none',
                ]}
              >
                <span
                  class={[styles['seek-hint-icon'], 'inline-flex shrink-0 items-center justify-center']}
                  data-pulse={String(current.kind === 'rate' && !current.fading)}
                >
                  <svg
                    key={current.pulse}
                    data-wave={String(wave)}
                    class={[
                      'size-3.5 overflow-visible',
                      current.direction === 'backward' && 'rotate-180',
                      wave && styles['seek-hint-wave'],
                    ]}
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="2.1"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                    focusable="false"
                  >
                    <path class={styles['seek-hint-chevron-1']} d="M5 7l5 5-5 5" />
                    <path class={styles['seek-hint-chevron-2']} d="M13 7l5 5-5 5" />
                  </svg>
                </span>
                <span data-app-player-seek-hint-label="" class="tabular-nums">
                  {primaryText.value}
                </span>
                {timeText.value && (
                  <>
                    <span class="h-2.5 w-px shrink-0 bg-white/16" />
                    <span class="ui-font-time shrink-0 font-medium text-white/68">{timeText.value}</span>
                  </>
                )}
              </div>
            </div>
          )}
        </div>
      )
    }
  },
})
