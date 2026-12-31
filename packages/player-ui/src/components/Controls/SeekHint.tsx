import type { PropType, Ref } from 'vue'
import type { usePipProgress } from '../../hooks/pictureInPicture/usePipProgress'
import type { SeekFeedback } from '../../hooks/useSeekFeedback'
import { format, number } from '@115master/utils'
import { computed, defineComponent, shallowRef, watch, watchEffect } from 'vue'
import { usePlayerContext } from '../../hooks/usePlayerProvide'
import styles from './SeekHint.module.css'

export const SEEK_HINT_EDGE_GAP = 12
const PIP_EDGE_GAP = 10
const PIP_COMPACT_EDGE_GAP = 8
const PANEL_WIDTH = 140
const PANEL_HEIGHT = 22
const TRACK_GAP = 3
const IMMERSIVE_TRACK_HEIGHT = 4
const IMMERSIVE_BOTTOM = IMMERSIVE_TRACK_HEIGHT + TRACK_GAP
const TRIANGLE = 'M0 1.8Q0 .1 1.58 1L8.1 5.03Q9.65 6 8.1 6.97L1.58 11Q0 11.9 0 10.2Z'

export interface PipSeekHintContext {
  hostRef: Readonly<Ref<HTMLDivElement | null>>
  controlsRef: Readonly<Ref<HTMLDivElement | null>>
  controlsVisible: Readonly<Ref<boolean>>
  compact: Readonly<Ref<boolean>>
  timeline: ReturnType<typeof usePipProgress>
}

function getTrackPosition(left: number, width: number, fraction: number) {
  return left + width * (Number.isFinite(fraction) ? number.boundary(fraction, 0, 1) : 0)
}

export function computeSeekHintLeft(params: {
  viewportWidth: number
  trackLeft: number
  trackWidth: number
  fraction: number
  pillWidth: number
  edgeGap?: number
}): number {
  const gap = params.edgeGap ?? SEEK_HINT_EDGE_GAP
  const centerX = getTrackPosition(params.trackLeft, params.trackWidth, params.fraction)
  const max = Math.max(gap, params.viewportWidth - gap - params.pillWidth)
  return number.boundary(centerX - params.pillWidth / 2, gap, max)
}

export default defineComponent({
  name: 'SeekHint',
  props: {
    pip: Object as PropType<PipSeekHintContext>,
  },
  setup(props) {
    const { capture, controls, pictureInPicture, playerCore, progressBar, refs, rootProps, seekFeedback } = usePlayerContext()
    const viewport = computed(() =>
      props.pip
        ? props.pip.hostRef.value
        : refs.rootRef.value?.querySelector<HTMLElement>('[data-app-player-viewport]') ?? refs.rootRef.value,
    )
    const transport = computed(() => props.pip ? null : controls.transportRef?.value ?? null)
    const edgeGap = computed(() => {
      if (!props.pip)
        return SEEK_HINT_EDGE_GAP
      return props.pip.compact.value ? PIP_COMPACT_EDGE_GAP : PIP_EDGE_GAP
    })
    const trackWrapper = computed(() => {
      if (props.pip) {
        return props.pip.controlsVisible.value
          ? props.pip.controlsRef.value?.querySelector<HTMLElement>('[data-app-player-progress-track]') ?? null
          : null
      }
      return controls.visible.value ? progressBar?.progressBarWrapperRef.value ?? null : null
    })
    const suppressed = computed(() => {
      if (rootProps.controlsDisabled)
        return true
      if (props.pip)
        return props.pip.timeline.dragging.value
      return Boolean(
        pictureInPicture.isPip.value
        || (controls.visible.value && (
          progressBar?.isPreviewVisible.value
          || progressBar?.isDragging.value
          || (capture?.clipModeActive.value && capture?.clipDraggingHandle.value != null)
        )),
      )
    })

    /** 抑制解除或切换宿主时，只有已经显示过的提示才可继续淡出。 */
    const feedback = shallowRef<SeekFeedback | null>(null)
    watch(
      [suppressed, () => seekFeedback?.message.value ?? null],
      ([isSuppressed, next]) => {
        feedback.value = isSuppressed || (next?.fading && feedback.value?.sequence !== next.sequence)
          ? null
          : next
      },
      { flush: 'sync', immediate: true },
    )

    const duration = computed(() => {
      const total = props.pip?.timeline.duration.value ?? playerCore.value?.duration ?? 0
      return Number.isFinite(total) && total > 0 ? total : 0
    })
    const elapsed = computed(() => {
      const time = props.pip?.timeline.elapsed.value ?? progressBar?.pendingSeekTime?.value ?? playerCore.value?.currentTime ?? 0
      return Number.isFinite(time) ? Math.max(0, time) : 0
    })
    const fraction = computed(() => {
      const progress = props.pip?.timeline.fraction.value ?? (progressBar?.displayedProgress.value ?? Number.NaN) / 100
      return Number.isFinite(progress) ? progress : elapsed.value / duration.value
    })
    const timeText = computed(() => duration.value > 0 ? format.durationFromSeconds(elapsed.value) : '')
    const amount = computed(() => {
      const current = feedback.value
      if (!current)
        return ''
      return String(current.kind === 'rate' ? current.rate : Number(current.seconds.toFixed(1)))
    })
    const announcement = shallowRef('')
    watch(feedback, (current, previous) => {
      if (!current) {
        announcement.value = ''
        return
      }
      if (current.fading)
        return
      if (current.kind === 'rate') {
        if (previous?.kind !== 'rate' || previous.holding !== current.holding || previous.rate !== current.rate)
          announcement.value = `${current.holding ? '快速播放' : '恢复播放'} ${amount.value} 倍`
      }
      else if (current.pulse !== previous?.pulse) {
        const direction = current.direction === 'forward' ? '快进' : '快退'
        announcement.value = `${direction} ${amount.value} 秒${timeText.value ? `，当前 ${timeText.value}` : ''}`
      }
    })

    const layout = shallowRef({
      viewportWidth: 0,
      trackLeft: 0,
      trackWidth: 0,
      bottom: IMMERSIVE_BOTTOM,
      pointBottom: IMMERSIVE_TRACK_HEIGHT / 2,
      inline: false,
    })

    function measure() {
      const player = viewport.value?.getBoundingClientRect()
      if (!player || player.width <= 0)
        return

      const wrapper = trackWrapper.value
      const track = wrapper?.querySelector('[data-app-player-progress-value]')?.parentElement
      const bar = track?.getBoundingClientRect()
      if (!bar || bar.width <= 0) {
        layout.value = {
          viewportWidth: player.width,
          trackLeft: 0,
          trackWidth: player.width,
          bottom: IMMERSIVE_BOTTOM,
          pointBottom: IMMERSIVE_TRACK_HEIGHT / 2,
          inline: false,
        }
        return
      }

      const maxBottom = Math.max(IMMERSIVE_BOTTOM, player.height - PANEL_HEIGHT)
      const transportWidth = transport.value?.getBoundingClientRect().width ?? 0
      layout.value = {
        viewportWidth: player.width,
        trackLeft: bar.left - player.left,
        trackWidth: bar.width,
        bottom: Math.min(player.bottom - bar.top + TRACK_GAP, maxBottom),
        pointBottom: player.bottom - (bar.top + bar.height / 2),
        // 单行时将面板留在轨道范围内，使首尾提示避开同排按钮。
        inline: rootProps.progressBarLayout === 'compact'
          && bar.width >= PANEL_WIDTH
          && bar.width < transportWidth - 1,
      }
    }

    const shown = computed(() => feedback.value !== null)
    watch([viewport, trackWrapper, transport, shown, () => rootProps.progressBarLayout], ([player, wrapper, row, visible], _, onCleanup) => {
      const host = player?.ownerDocument.defaultView
      if (!host || !visible)
        return
      measure()
      host.addEventListener('resize', measure)
      const observer = host.ResizeObserver ? new host.ResizeObserver(measure) : undefined
      const bar = wrapper?.querySelector('[data-app-player-progress-value]')?.parentElement
      for (const element of [player, row, wrapper, bar]) {
        if (element)
          observer?.observe(element, { box: 'border-box' })
      }
      onCleanup(() => {
        host.removeEventListener('resize', measure)
        observer?.disconnect()
      })
    }, { flush: 'post', immediate: true })

    watchEffect((onCleanup) => {
      const root = props.pip && viewport.value?.ownerDocument.documentElement
      if (!root || !shown.value)
        return
      root.style.setProperty('--x-player-pip-seek-hint-offset', `${layout.value.bottom + PANEL_HEIGHT}px`)
      onCleanup(() => root.style.removeProperty('--x-player-pip-seek-hint-offset'))
    }, { flush: 'post' })

    const width = computed(() => layout.value.viewportWidth > 0
      ? Math.min(PANEL_WIDTH, Math.max(0, layout.value.viewportWidth - 2 * edgeGap.value))
      : PANEL_WIDTH)
    const positions = computed(() => {
      const { viewportWidth, trackLeft, trackWidth, inline } = layout.value
      const track = inline
        ? { viewportWidth: trackWidth, trackLeft: 0, trackWidth, edgeGap: 0 }
        : { viewportWidth, trackLeft, trackWidth, edgeGap: edgeGap.value }
      return {
        point: getTrackPosition(trackLeft, trackWidth, fraction.value),
        panel: computeSeekHintLeft({ ...track, fraction: fraction.value, pillWidth: width.value }) + (inline ? trackLeft : 0),
      }
    })

    return () => {
      const current = feedback.value
      const wave = current?.kind === 'seek'
      const holding = current?.kind === 'rate' && current.holding
      return (
        <div class="ui-z-elevated @container/seek-hint pointer-events-none absolute inset-0 overflow-hidden">
          <span class="sr-only" role="status" aria-live="polite" aria-atomic="true">
            {announcement.value}
          </span>
          {current && (
            <>
              <div
                class={styles['seek-hint-anchor']}
                style={{ left: `${positions.value.panel}px`, bottom: `${layout.value.bottom}px`, width: `${width.value}px` }}
              >
                <div
                  data-app-player-seek-hint=""
                  data-pip={props.pip ? 'true' : undefined}
                  data-kind={current.kind}
                  data-direction={current.direction}
                  data-fading={String(current.fading)}
                  data-holding={String(holding)}
                  aria-hidden="true"
                  class={styles['seek-hint-pill']}
                >
                  <span class={styles['seek-hint-icon']}>
                    {current.kind === 'rate' && !holding
                      ? (
                          <svg width="9" height="11" viewBox="0 0 9 12" fill="currentColor" focusable="false">
                            <path d={TRIANGLE} />
                          </svg>
                        )
                      : (
                          <svg
                            key={current.pulse}
                            data-wave={String(wave)}
                            class={current.direction === 'backward' ? '-scale-x-100' : undefined}
                            width="17"
                            height="11"
                            viewBox="0 0 19 12"
                            fill="currentColor"
                            focusable="false"
                          >
                            <path class={styles['seek-hint-rear']} d={TRIANGLE} />
                            <path class={styles['seek-hint-front']} d={TRIANGLE} transform="translate(10.125 0)" />
                          </svg>
                        )}
                  </span>
                  <span class={styles['seek-hint-time']}>{timeText.value}</span>
                  <span data-app-player-seek-hint-label="" data-length={amount.value.length} class={styles['seek-hint-value']}>
                    {amount.value}
                    <span class={styles['seek-hint-unit']}>{wave ? '秒' : '×'}</span>
                  </span>
                </div>
              </div>
              <div
                data-app-player-seek-point=""
                data-fading={String(current.fading)}
                aria-hidden="true"
                class={styles['seek-hint-point']}
                style={{ left: `${positions.value.point}px`, bottom: `${layout.value.pointBottom}px` }}
              >
                <span key={current.pulse} data-wave={String(wave)} />
              </div>
            </>
          )}
        </div>
      )
    }
  },
})
