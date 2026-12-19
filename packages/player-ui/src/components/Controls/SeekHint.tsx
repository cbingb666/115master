import type { PropType, Ref } from 'vue'
import type { usePipProgress } from '../../hooks/pictureInPicture/usePipProgress'
import type { SeekFeedback } from '../../hooks/useSeekFeedback'
import { format, number } from '@115master/utils'
import { computed, defineComponent, onScopeDispose, shallowRef, watch } from 'vue'
import { usePlayerContext } from '../../hooks/usePlayerProvide'
import styles from './SeekHint.module.css'

/** 与 TimelinePreview 保持一致的主视口左右夹紧安全边距。 */
export const SEEK_HINT_EDGE_GAP = 12
/** 画中画常规宽度（与 px-2.5 边栏对齐）及紧凑窄窗左右夹紧安全边距。 */
export const PIP_SEEK_HINT_EDGE_GAP = 10
export const PIP_COMPACT_SEEK_HINT_EDGE_GAP = 8
/** 沉浸态 4px 细进度条 + 8px 间距，28px 胶囊顶边落于 40px（距默认 48px 字幕留 8px 净空）。 */
const IMMERSIVE_BOTTOM_OFFSET = 12
/** 画中画沉浸态 4px 细进度条 + 6px 间距。 */
const PIP_IMMERSIVE_BOTTOM_OFFSET = 10
/** 展开态主进度条 / 画中画进度条上方的呼吸间距。 */
const CONTROLS_TRACK_GAP = 10
const PIP_CONTROLS_TRACK_GAP = 8
const PIP_COMPACT_CONTROLS_TRACK_GAP = 6
const MAIN_TRACK_HEIGHT = 8
const PIP_TOP_CLEARANCE = 8
const RESULT_CARD_AVOID_GAP = 8

export interface PipSeekHintContext {
  hostRef: Readonly<Ref<HTMLDivElement | null>>
  controlsRef: Readonly<Ref<HTMLDivElement | null>>
  controlsVisible: Readonly<Ref<boolean>>
  compact: Readonly<Ref<boolean>>
  timeline: ReturnType<typeof usePipProgress>
}

interface ScheduledFrame {
  host: Window & typeof globalThis
  id: number
}

export function computeSeekHintLeft(params: {
  viewportWidth: number
  trackLeft: number
  trackWidth: number
  fraction: number
  pillWidth: number
  edgeGap?: number
  maxRight?: number
}): number {
  const gap = params.edgeGap ?? SEEK_HINT_EDGE_GAP
  const clampedFraction = Number.isFinite(params.fraction)
    ? number.boundary(params.fraction, 0, 1)
    : 0
  const centerX = params.trackLeft + params.trackWidth * clampedFraction
  const min = gap
  const rightLimit = params.maxRight !== undefined
    ? Math.min(params.viewportWidth - gap, params.maxRight)
    : params.viewportWidth - gap
  const max = Math.max(min, rightLimit - params.pillWidth)
  return number.boundary(centerX - params.pillWidth / 2, min, max)
}

export default defineComponent({
  name: 'SeekHint',
  props: {
    pip: Object as PropType<PipSeekHintContext>,
  },
  setup(props) {
    const { capture, controls, pictureInPicture, playerCore, progressBar, refs, rootProps, seekFeedback } = usePlayerContext()
    const pillRef = shallowRef<HTMLDivElement | null>(null)
    const left = shallowRef(SEEK_HINT_EDGE_GAP)
    const bottom = shallowRef(IMMERSIVE_BOTTOM_OFFSET)
    const snap = shallowRef(true)
    let snapFrame: ScheduledFrame | undefined
    let measureFrame: ScheduledFrame | undefined
    let lastLayoutKey = ''

    const viewport = computed(() =>
      props.pip
        ? props.pip.hostRef.value
        : refs.rootRef.value?.querySelector<HTMLElement>('[data-app-player-viewport]') ?? refs.rootRef.value,
    )

    const metrics = computed(() => {
      if (!props.pip) {
        return {
          edgeGap: SEEK_HINT_EDGE_GAP,
          immersiveBottom: IMMERSIVE_BOTTOM_OFFSET,
          controlsGap: CONTROLS_TRACK_GAP,
          trackHeight: MAIN_TRACK_HEIGHT,
        }
      }
      const compact = props.pip.compact.value
      return {
        edgeGap: compact ? PIP_COMPACT_SEEK_HINT_EDGE_GAP : PIP_SEEK_HINT_EDGE_GAP,
        immersiveBottom: PIP_IMMERSIVE_BOTTOM_OFFSET,
        controlsGap: compact ? PIP_COMPACT_CONTROLS_TRACK_GAP : PIP_CONTROLS_TRACK_GAP,
        trackHeight: compact ? 4 : 6,
      }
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

    /** 仅允许活跃态或当前宿主已挂载的同 sequence 进入退场帧，阻止抑制解除或切回主窗时首次挂载退场中“幽灵胶囊”。 */
    const feedback = shallowRef<SeekFeedback | null>(null)
    watch(
      [suppressed, () => seekFeedback?.message.value ?? null],
      ([isSuppressed, next]) => {
        if (isSuppressed || !next) {
          feedback.value = null
          return
        }
        if (next.fading && feedback.value?.sequence !== next.sequence) {
          feedback.value = null
          return
        }
        feedback.value = next
      },
      { flush: 'sync', immediate: true },
    )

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
      if (props.pip)
        return props.pip.timeline.duration.value
      const total = playerCore.value?.duration ?? 0
      return Number.isFinite(total) && total > 0 ? total : 0
    })

    const currentTime = computed(() => {
      if (props.pip)
        return Math.max(0, props.pip.timeline.elapsed.value)
      const elapsed = playerCore.value?.currentTime ?? 0
      return Number.isFinite(elapsed) ? Math.max(0, elapsed) : 0
    })

    const timeText = computed(() => duration.value > 0 ? format.durationFromSeconds(currentTime.value) : '')

    const fraction = computed(() => {
      if (props.pip)
        return number.boundary(props.pip.timeline.fraction.value, 0, 1)
      const progress = (progressBar?.displayedProgress.value ?? Number.NaN) / 100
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

    function getHostWindow() {
      return viewport.value?.ownerDocument.defaultView ?? window
    }

    function cancelSnapFrame() {
      if (snapFrame !== undefined) {
        snapFrame.host.cancelAnimationFrame(snapFrame.id)
        snapFrame = undefined
      }
    }

    function cancelFrames() {
      cancelSnapFrame()
      if (measureFrame !== undefined) {
        measureFrame.host.cancelAnimationFrame(measureFrame.id)
        measureFrame = undefined
      }
    }

    function getResultCardRect(player: HTMLElement): DOMRect | null {
      if (props.pip || !capture?.resultCard.value)
        return null
      const card = player.querySelector<HTMLElement>('[data-app-capture-result-card]')
      if (!card)
        return null
      const rect = card.getBoundingClientRect()
      return rect.width > 0 && rect.height > 0 ? rect : null
    }

    function readLayoutKey() {
      const player = viewport.value
      if (!player)
        return ''
      const rect = player.getBoundingClientRect()
      const wrapperRect = trackWrapper.value?.getBoundingClientRect()
      const trackWidth = wrapperRect ? Math.round(wrapperRect.width) : 0
      const clipRect = !props.pip && capture?.clipModeActive.value
        ? controls.clipToolbarRef?.value?.getBoundingClientRect()
        : undefined
      const clipHeight = clipRect ? Math.round(clipRect.height) : 0
      const cardRect = getResultCardRect(player)
      const cardKey = cardRect ? `${Math.round(cardRect.left)}x${Math.round(cardRect.top)}` : '0'
      return `${Math.round(rect.width)}x${Math.round(rect.height)}:${trackWidth}:${clipHeight}:${cardKey}`
    }

    function measureTrack(playerRect: DOMRect, pillHeight: number) {
      const { immersiveBottom, controlsGap, trackHeight } = metrics.value
      const wrapper = trackWrapper.value
      const wrapperRect = wrapper?.getBoundingClientRect()
      if (!wrapper || !wrapperRect || wrapperRect.width <= 0)
        return { trackLeft: 0, trackWidth: playerRect.width, bottom: immersiveBottom }

      const trackBar = wrapper.querySelector<HTMLElement>('[data-app-player-progress-value]')?.parentElement
      const barTop = trackBar
        ? trackBar.getBoundingClientRect().top
        : wrapperRect.top + (wrapperRect.height - trackHeight) / 2
      let anchorTop = barTop

      // compact 单行布局下 8px 轨道与 50px 同排按钮垂直居中，抬升至同排顶边之上以避免首尾区间重叠。
      if (!props.pip && rootProps.progressBarLayout === 'compact') {
        const transportRect = controls.transportRef?.value?.getBoundingClientRect()
        if (transportRect && transportRect.width > 0 && wrapperRect.width < transportRect.width - 1)
          anchorTop = Math.min(barTop, transportRect.top)
      }

      // A-B 片段截取模式在进度条上方展示工具栏，顺势抬升至工具栏顶边之上避免重叠。
      if (!props.pip && capture?.clipModeActive.value) {
        const clipToolbarRect = controls.clipToolbarRef?.value?.getBoundingClientRect()
        if (clipToolbarRect && clipToolbarRect.height > 0)
          anchorTop = Math.min(anchorTop, clipToolbarRect.top)
      }

      const rawBottom = Math.max(immersiveBottom, Math.round(playerRect.bottom - anchorTop) + controlsGap)
      const maxBottom = playerRect.height > 0
        ? Math.max(immersiveBottom, Math.round(playerRect.height - pillHeight - PIP_TOP_CLEARANCE))
        : rawBottom
      return {
        trackLeft: wrapperRect.left - playerRect.left,
        trackWidth: wrapperRect.width,
        bottom: Math.min(rawBottom, maxBottom),
      }
    }

    function resolveResultCardAvoidance(
      player: HTMLElement,
      playerRect: DOMRect,
      baseBottom: number,
      pillWidth: number,
      pillHeight: number,
    ): { bottom: number, maxRight?: number } {
      const cardRect = getResultCardRect(player)
      if (!cardRect)
        return { bottom: baseBottom }

      const pillBottomY = playerRect.bottom - baseBottom
      const pillTopY = pillBottomY - pillHeight
      if (pillBottomY <= cardRect.top || pillTopY >= cardRect.bottom)
        return { bottom: baseBottom }

      const cardLeftInPlayer = cardRect.left - playerRect.left - RESULT_CARD_AVOID_GAP
      if (cardLeftInPlayer - pillWidth >= metrics.value.edgeGap)
        return { bottom: baseBottom, maxRight: cardLeftInPlayer }

      const lifted = Math.round(playerRect.bottom - cardRect.top) + metrics.value.controlsGap
      const maxBottom = playerRect.height > 0
        ? Math.max(metrics.value.immersiveBottom, Math.round(playerRect.height - pillHeight - PIP_TOP_CLEARANCE))
        : lifted
      return { bottom: Math.min(Math.max(baseBottom, lifted), maxBottom) }
    }

    function updatePosition() {
      const player = viewport.value
      const pill = pillRef.value
      if (!player || !pill)
        return

      const playerRect = player.getBoundingClientRect()
      if (playerRect.width <= 0)
        return

      const pillRect = pill.getBoundingClientRect()
      const pillWidth = pill.offsetWidth || pillRect.width
      const pillHeight = pill.offsetHeight || pillRect.height || (props.pip ? 24 : 28)
      const track = measureTrack(playerRect, pillHeight)
      const avoidance = resolveResultCardAvoidance(player, playerRect, track.bottom, pillWidth, pillHeight)

      lastLayoutKey = readLayoutKey()
      left.value = computeSeekHintLeft({
        viewportWidth: playerRect.width,
        trackLeft: track.trackLeft,
        trackWidth: track.trackWidth,
        fraction: fraction.value,
        pillWidth,
        edgeGap: metrics.value.edgeGap,
        maxRight: avoidance.maxRight,
      })
      bottom.value = avoidance.bottom
    }

    function snapPosition() {
      cancelSnapFrame()
      snap.value = true
      updatePosition()
      const host = getHostWindow()
      snapFrame = {
        host,
        id: host.requestAnimationFrame(() => {
          snapFrame = {
            host,
            id: host.requestAnimationFrame(() => {
              snapFrame = undefined
              snap.value = false
            }),
          }
        }),
      }
    }

    function schedulePosition() {
      if (measureFrame !== undefined)
        return
      const host = getHostWindow()
      measureFrame = {
        host,
        id: host.requestAnimationFrame(() => {
          measureFrame = undefined
          updatePosition()
        }),
      }
    }

    function handleLayoutResize() {
      if (!feedback.value)
        return
      const nextKey = readLayoutKey()
      if (lastLayoutKey && nextKey && nextKey !== lastLayoutKey) {
        snapPosition()
        return
      }
      schedulePosition()
    }

    watch(
      [
        viewport,
        trackWrapper,
        () => props.pip ? null : controls.transportRef?.value ?? null,
        () => props.pip ? null : controls.clipToolbarRef?.value ?? null,
      ],
      (targets, _, onCleanup) => {
        const host = getHostWindow()
        host.addEventListener('resize', handleLayoutResize)
        const Observer = host.ResizeObserver
        const observer = Observer ? new Observer(handleLayoutResize) : undefined
        if (observer) {
          for (const el of targets) {
            if (el)
              observer.observe(el, { box: 'border-box' })
          }
        }
        onCleanup(() => {
          host.removeEventListener('resize', handleLayoutResize)
          observer?.disconnect()
        })
      },
      { flush: 'post', immediate: true },
    )

    watch(
      pillRef,
      (el, _, onCleanup) => {
        const Observer = getHostWindow().ResizeObserver
        if (!el || !Observer)
          return
        const observer = new Observer(schedulePosition)
        observer.observe(el, { box: 'border-box' })
        onCleanup(() => observer.disconnect())
      },
      { flush: 'post', immediate: true },
    )

    // 隐藏态首次弹出时直接落位（双帧后再解除 snap），避免首帧从上次残留的 X/Y 位置跨屏飞移；仅在已可见期间启用平滑跟随。
    watch(
      () => feedback.value !== null,
      (visible, previous) => {
        if (visible && !previous) {
          snapPosition()
        }
        else if (!visible) {
          cancelSnapFrame()
          lastLayoutKey = ''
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
        metrics,
        trackWrapper,
        () => rootProps.progressBarLayout,
        () => props.pip ? false : Boolean(capture?.clipModeActive.value),
        () => props.pip ? null : controls.clipToolbarRef?.value ?? null,
        () => props.pip ? null : capture?.resultCard.value?.id ?? null,
        () => props.pip ? props.pip.controlsVisible.value : controls.visible.value,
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
      const isPip = Boolean(props.pip)
      return (
        <div class="ui-z-elevated @container/seek-hint pointer-events-none absolute inset-0 overflow-hidden">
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
                data-pip={isPip ? 'true' : undefined}
                data-kind={current.kind}
                data-direction={current.direction}
                data-fading={String(current.fading)}
                aria-hidden="true"
                class={[
                  styles['seek-hint-pill'],
                  'inline-flex items-center rounded-full leading-none font-semibold whitespace-nowrap select-none',
                  isPip
                    ? 'h-6 max-w-[calc(100cqi-1rem)] gap-1 px-2 text-[11px]'
                    : 'h-7 max-w-[calc(100cqi-1.5rem)] gap-1.5 px-2.5 text-xs',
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
                      'overflow-visible',
                      isPip ? 'size-3' : 'size-3.5',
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
                    <span class={['h-2.5 w-px shrink-0 bg-white/16', isPip && '@max-[17.5rem]/seek-hint:hidden']} />
                    <span class={['ui-font-time shrink-0 font-medium text-white/68', isPip && '@max-[17.5rem]/seek-hint:hidden']}>{timeText.value}</span>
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
