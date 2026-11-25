import type {
  ActiveRenderMode,
  BeautyGanStatus,
  BeautySmoothingMode,
  VideoColorStatus,
} from '../videoColor'
import { defineComponent } from 'vue'
import { usePlayerContext } from '../hooks/usePlayerProvide'
import { segmentationMaskColors } from '../videoColor'

const timingBudgetMs = 33.3
const GROUP_CARD_CLASS = 'rounded-xl bg-[color-mix(in_oklab,var(--ui-field-surface)_50%,var(--ui-surface-bg,var(--color-base-100)))]'

const activeModeLabels: Record<ActiveRenderMode, string> = {
  'sdr-passthrough': 'SDR 直通',
  'color-grading': '色彩调色',
  'beauty-guided': '引导滤波',
  'beauty-gan': 'GAN',
}

function formatNumber(value: number | undefined) {
  return value === undefined ? '—' : value.toFixed(1)
}

function formatMs(value: number | undefined) {
  return value === undefined ? '—' : `${value.toFixed(1)} ms`
}

function timingBarWidth(value: number | undefined) {
  if (value === undefined || value <= 0)
    return '0%'
  return `${Math.min(100, Math.max(4, (value / timingBudgetMs) * 100)).toFixed(1)}%`
}

function timingBarColor(value: number | undefined) {
  if (value === undefined)
    return 'bg-transparent'
  if (value <= 8)
    return 'bg-success'
  if (value <= 16.7)
    return 'bg-info'
  if (value <= timingBudgetMs)
    return 'bg-warning'
  return 'bg-error'
}

function resolveModeLabel(
  status: VideoColorStatus,
  beautySupported: boolean,
  beautyRequested: boolean,
  beautyMode: BeautySmoothingMode,
  ganStatus: BeautyGanStatus,
): string {
  if (beautySupported && beautyRequested) {
    if (beautyMode === 'gan') {
      if (ganStatus === 'loading')
        return 'GAN 加载中'
      if (ganStatus === 'fallback')
        return '引导滤波 · 回退'
      return 'GAN'
    }
    return '引导滤波'
  }
  if (status.kind === 'active')
    return activeModeLabels[status.mode]
  return beautySupported ? '仅分割' : '原画直通'
}

export default defineComponent({
  name: 'VideoColorDebugOverlay',

  setup() {
    const { videoColor } = usePlayerContext()

    return () => {
      const { beauty, debug } = videoColor
      if (!debug.visible.value)
        return null

      const stats = debug.snapshot.value
      const segmentation = debug.segmentationInfo.value
      const status = videoColor.status.value
      const beautySupported = beauty.supported.value
      const beautyRequested = beauty.smoothing.value > 0
      const beautyMode = beauty.mode.value
      const ganStatus = beauty.ganStatus.value
      const delegate = beauty.delegate.value
      const beautyUnavailable = beautySupported && beauty.status.value === 'unavailable'
      const webglUnavailable = status.kind === 'unavailable'
      const recovering = status.kind === 'recovering'
      const statusUnavailable = webglUnavailable || (beautyRequested && beautyUnavailable)
      const showGanMetrics = beautySupported && beautyRequested && beautyMode === 'gan' && ganStatus !== 'fallback'

      const modeLabel = resolveModeLabel(status, beautySupported, beautyRequested, beautyMode, ganStatus)

      const statusMeta = statusUnavailable
        ? { label: '不可用', dotClass: 'status-error', pillClass: 'bg-error/15 text-error' }
        : recovering
          ? { label: '恢复中', dotClass: 'status-warning', pillClass: 'bg-warning/15 text-warning' }
          : stats?.paused
            ? { label: '已暂停', dotClass: 'bg-base-content/40', pillClass: 'bg-base-content/8 ui-text-muted' }
            : stats?.playbackFps === undefined
              ? { label: '采样中', dotClass: 'status-warning', pillClass: 'bg-warning/15 text-warning' }
              : { label: '运行中', dotClass: 'status-success', pillClass: 'bg-success/12 text-base-content/90' }

      const processedFpsClass = stats && stats.playbackFps !== undefined && stats.processedFps !== undefined && stats.playbackFps > 0
        ? stats.processedFps / stats.playbackFps < 0.6
          ? 'text-error'
          : stats.processedFps / stats.playbackFps < 0.85
            ? 'text-warning'
            : 'text-base-content'
        : 'text-base-content'

      const droppedFramesClass = !stats || stats.droppedFrames === undefined || stats.droppedFrames === 0
        ? 'text-base-content'
        : stats.droppedFrames >= 5
          ? 'text-error'
          : 'text-warning'

      const timings: Array<{ label: string, value: number | undefined }> = [
        ...(beautySupported ? [{ label: '皮肤分割', value: stats?.segmentationMs ?? segmentation?.elapsedMs }] : []),
        { label: '渲染提交', value: stats?.submissionMs },
        ...(showGanMetrics
          ? [
              { label: 'GAN 推理', value: stats?.ganInferenceMs },
              { label: 'GAN 取帧至提交', value: stats?.ganFrameMs },
            ]
          : []),
      ]

      const resolution = stats?.width && stats?.height ? `${stats.width} × ${stats.height}` : '—'
      const sampling = !statusUnavailable && !recovering && !stats?.paused && stats?.playbackFps === undefined

      return (
        <section
          aria-label="视频色彩调试面板"
          data-theme="dark"
          class="ui-surface-overlay rounded-field ui-z-raised pointer-events-none absolute top-20 right-4 w-80 max-w-[calc(100%-2rem)] space-y-3 overflow-hidden p-3.5 text-xs leading-4 tabular-nums select-none sm:right-6 sm:max-w-[calc(100%-3rem)]"
        >
          <header class="space-y-2">
            <div class="flex items-center justify-between gap-2">
              <h2 class="text-base-content min-w-0 truncate text-sm leading-5 font-semibold">视频色彩调试面板</h2>
              <span class={['inline-flex shrink-0 items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] leading-4 font-medium', statusMeta.pillClass]}>
                <span aria-hidden="true" class={['status status-xs', statusMeta.dotClass]} />
                {statusMeta.label}
              </span>
            </div>
            <div class="flex items-center justify-between gap-2">
              <span class="ui-text-muted truncate font-mono text-[11px] leading-4">{resolution}</span>
              <div class="flex shrink-0 items-center gap-1.5">
                <span class="bg-base-content/8 text-base-content/85 inline-flex items-center rounded-full px-2 py-0.5 text-[10px] leading-3.5 font-medium">
                  {modeLabel}
                </span>
                {beautySupported && (
                  <span class={[
                    'inline-flex items-center rounded-full px-2 py-0.5 font-mono text-[10px] leading-3.5 font-medium',
                    delegate === 'CPU' ? 'bg-warning/15 text-warning' : 'bg-base-content/8 text-base-content/85',
                  ]}
                  >
                    {delegate ?? '—'}
                  </span>
                )}
              </div>
            </div>
          </header>

          {status.kind === 'unavailable' && (
            <p role="status" class="alert alert-soft alert-error rounded-xl px-3 py-2 text-[11px] leading-4">
              {status.message}
            </p>
          )}

          {beautySupported && (
            <div class={[GROUP_CARD_CLASS, 'overflow-hidden']}>
              <div
                class={[
                  'relative flex aspect-video max-h-[22vh] w-full items-center justify-center overflow-hidden',
                  segmentation ? 'bg-black/45' : beautyUnavailable ? 'bg-base-content/[0.02]' : 'bg-black/25',
                ]}
              >
                <canvas
                  ref={debug.segmentationCanvas}
                  aria-label="同帧原始分割预览"
                  class={segmentation ? 'block h-full w-full object-contain' : 'hidden'}
                />
                {segmentation
                  ? (
                      <>
                        <span class="absolute top-2 left-2 rounded-full bg-black/60 px-2 py-0.5 text-[10px] leading-3.5 font-medium text-white/90">
                          语义分割
                        </span>
                        <span class="absolute top-2 right-2 rounded-full bg-black/60 px-2 py-0.5 font-mono text-[10px] leading-3.5 text-white/90">
                          {`${segmentation.mediaTime.toFixed(3)} s`}
                        </span>
                      </>
                    )
                  : beautyUnavailable
                    ? (
                        <p class="text-error px-3 text-center text-xs font-medium">
                          当前画面无法分割
                        </p>
                      )
                    : (
                        <div
                          role="status"
                          aria-label="等待分割结果"
                          class="skeleton h-full w-full rounded-none"
                        />
                      )}
              </div>

              <ul aria-label="语义分割图例" class="grid grid-cols-3 gap-x-2 gap-y-1.5 px-3 py-2.5">
                {segmentationMaskColors.map(({ label, rgb }) => (
                  <li key={label} class="ui-text-muted flex min-w-0 items-center gap-1.5 text-[11px] leading-4">
                    <span
                      aria-hidden="true"
                      class="size-2 shrink-0 rounded-full"
                      style={{ backgroundColor: `rgb(${rgb.join(' ')})` }}
                    />
                    <span class="truncate">{label}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div class={[GROUP_CARD_CLASS, 'space-y-3.5 p-3']}>
            <dl class="grid grid-cols-3 gap-2.5">
              <div class="min-w-0">
                <dt class="ui-text-muted truncate text-[11px] leading-4">播放帧率</dt>
                <dd class="text-base-content mt-1.5 flex h-4 items-baseline gap-0.5 font-mono text-sm leading-none font-semibold">
                  {sampling
                    ? <span aria-hidden="true" class="skeleton block h-3.5 w-11 rounded-md" />
                    : (
                        <>
                          <span>{formatNumber(stats?.playbackFps)}</span>
                          {stats?.playbackFps !== undefined && <span class="ui-text-muted text-[10px] font-normal">fps</span>}
                        </>
                      )}
                </dd>
              </div>
              <div class="min-w-0">
                <dt class="ui-text-muted truncate text-[11px] leading-4">处理帧率</dt>
                <dd class={['mt-1.5 flex h-4 items-baseline gap-0.5 font-mono text-sm leading-none font-semibold', processedFpsClass]}>
                  {sampling
                    ? <span aria-hidden="true" class="skeleton block h-3.5 w-11 rounded-md" />
                    : (
                        <>
                          <span>{formatNumber(stats?.processedFps)}</span>
                          {stats?.processedFps !== undefined && <span class="ui-text-muted text-[10px] font-normal">fps</span>}
                        </>
                      )}
                </dd>
              </div>
              <div class="min-w-0">
                <dt class="ui-text-muted truncate text-[11px] leading-4">区间丢帧</dt>
                <dd class={['mt-1.5 flex h-4 items-baseline gap-0.5 font-mono text-sm leading-none font-semibold', droppedFramesClass]}>
                  {sampling
                    ? <span aria-hidden="true" class="skeleton block h-3.5 w-10 rounded-md" />
                    : (
                        <>
                          <span>{stats?.droppedFrames === undefined ? '—' : stats.droppedFrames}</span>
                          {stats?.droppedFrames !== undefined && <span class="ui-text-muted text-[10px] font-normal">帧</span>}
                        </>
                      )}
                </dd>
              </div>
            </dl>

            <dl class="space-y-2.5">
              {timings.map(({ label, value }) => (
                <div key={label} class="space-y-1.5">
                  <div class="flex items-baseline justify-between gap-3">
                    <dt class="ui-text-muted text-[11px] leading-4">{label}</dt>
                    <dd class="text-base-content font-mono text-[11px] leading-4 font-medium">
                      {formatMs(value)}
                    </dd>
                  </div>
                  <div aria-hidden="true" class="bg-base-content/10 h-1 w-full overflow-hidden rounded-full">
                    <div
                      class={['h-full rounded-full transition-[width] duration-200 ease-[var(--ui-ease-settle)] motion-reduce:transition-none', timingBarColor(value)]}
                      style={{ width: timingBarWidth(value) }}
                    />
                  </div>
                </div>
              ))}
            </dl>
          </div>
        </section>
      )
    }
  },
})
