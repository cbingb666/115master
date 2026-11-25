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
    return 'bg-success/80'
  if (value <= 16.7)
    return 'bg-info/80'
  if (value <= timingBudgetMs)
    return 'bg-warning/80'
  return 'bg-error/80'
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
        ? { label: '不可用', dotClass: 'status-error', textClass: 'text-error' }
        : recovering
          ? { label: '恢复中', dotClass: 'status-warning', textClass: 'text-warning' }
          : stats?.paused
            ? { label: '已暂停', dotClass: 'bg-white/40', textClass: 'text-white/60' }
            : stats?.playbackFps === undefined
              ? { label: '采样中', dotClass: 'status-warning', textClass: 'text-warning' }
              : { label: '运行中', dotClass: 'status-success', textClass: 'text-white/75' }

      const processedFpsClass = stats && stats.playbackFps !== undefined && stats.processedFps !== undefined && stats.playbackFps > 0
        ? stats.processedFps / stats.playbackFps < 0.6
          ? 'text-error'
          : stats.processedFps / stats.playbackFps < 0.85
            ? 'text-warning'
            : 'text-white'
        : 'text-white'

      const droppedFramesClass = !stats || stats.droppedFrames === undefined || stats.droppedFrames === 0
        ? 'text-white'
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
          class="ui-surface-overlay rounded-field ui-z-raised pointer-events-none absolute top-20 right-4 w-76 max-w-[calc(100%-2rem)] overflow-hidden p-3 text-xs leading-4 tabular-nums select-none sm:right-6 sm:max-w-[calc(100%-3rem)]"
        >
          <header class="pb-2.5">
            <div class="flex items-center justify-between gap-2">
              <h2 class="text-xs font-semibold tracking-wide text-white">视频色彩调试面板</h2>
              <span class={['inline-flex shrink-0 items-center gap-1.5 text-[11px] font-medium', statusMeta.textClass]}>
                <span aria-hidden="true" class={['status status-sm', statusMeta.dotClass]} />
                {statusMeta.label}
              </span>
            </div>
            <div class="mt-1.5 flex items-center justify-between gap-2 text-[11px] text-white/60">
              <span class="truncate font-mono text-white/75">{resolution}</span>
              <div class="flex shrink-0 items-center gap-1.5">
                <span class="rounded bg-white/10 px-1.5 py-0.5 text-[10px] leading-none font-medium text-white/80">
                  {modeLabel}
                </span>
                {beautySupported && (
                  <span class={[
                    'rounded px-1.5 py-0.5 font-mono text-[10px] leading-none font-medium',
                    delegate === 'CPU' ? 'bg-warning/15 text-warning' : 'bg-white/10 text-white/85',
                  ]}
                  >
                    {delegate ?? '—'}
                  </span>
                )}
              </div>
            </div>
            {status.kind === 'unavailable' && (
              <p class="text-error mt-1.5 text-[11px]">{status.message}</p>
            )}
          </header>

          {beautySupported && (
            <div class="pb-2.5">
              <div
                class={[
                  'relative flex aspect-video max-h-[22vh] w-full items-center justify-center overflow-hidden rounded-lg border',
                  segmentation ? 'border-white/10 bg-black/40' : beautyUnavailable ? 'border-dashed border-white/10 bg-white/[0.03]' : 'border-white/10',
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
                        <span class="absolute top-1.5 left-1.5 rounded bg-black/60 px-1.5 py-0.5 text-[10px] leading-none font-medium text-white/85">
                          语义分割
                        </span>
                        <span class="absolute top-1.5 right-1.5 rounded bg-black/60 px-1.5 py-0.5 font-mono text-[10px] leading-none text-white/85">
                          {`${segmentation.mediaTime.toFixed(3)} s`}
                        </span>
                      </>
                    )
                  : beautyUnavailable
                    ? (
                        <p class="text-error px-3 text-center text-[11px] font-medium">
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

              <ul aria-label="语义分割图例" class="mt-2 grid grid-cols-3 gap-x-2 gap-y-1">
                {segmentationMaskColors.map(({ label, rgb }) => (
                  <li key={label} class="flex min-w-0 items-center gap-1.5 text-[10px] leading-3.5 text-white/75">
                    <span
                      aria-hidden="true"
                      class="size-1.5 shrink-0 rounded-full ring-1 ring-white/20"
                      style={{ backgroundColor: `rgb(${rgb.join(' ')})` }}
                    />
                    <span class="truncate">{label}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div class="space-y-2.5 border-t border-white/10 pt-2.5">
            <dl class="grid grid-cols-3 gap-1.5">
              <div class="rounded-lg bg-white/[0.06] px-2 py-1.5">
                <dt class="text-[10px] leading-3.5 text-white/60">播放帧率</dt>
                <dd class="mt-1 flex h-3.5 items-baseline gap-0.5 font-mono text-sm leading-none font-semibold text-white">
                  {sampling
                    ? <span aria-hidden="true" class="skeleton block h-3.5 w-12 rounded" />
                    : (
                        <>
                          <span>{formatNumber(stats?.playbackFps)}</span>
                          {stats?.playbackFps !== undefined && <span class="text-[10px] font-normal text-white/50">fps</span>}
                        </>
                      )}
                </dd>
              </div>
              <div class="rounded-lg bg-white/[0.06] px-2 py-1.5">
                <dt class="text-[10px] leading-3.5 text-white/60">处理帧率</dt>
                <dd class={['mt-1 flex h-3.5 items-baseline gap-0.5 font-mono text-sm leading-none font-semibold', processedFpsClass]}>
                  {sampling
                    ? <span aria-hidden="true" class="skeleton block h-3.5 w-12 rounded" />
                    : (
                        <>
                          <span>{formatNumber(stats?.processedFps)}</span>
                          {stats?.processedFps !== undefined && <span class="text-[10px] font-normal text-white/50">fps</span>}
                        </>
                      )}
                </dd>
              </div>
              <div class="rounded-lg bg-white/[0.06] px-2 py-1.5">
                <dt class="text-[10px] leading-3.5 text-white/60">区间丢帧</dt>
                <dd class={['mt-1 flex h-3.5 items-baseline gap-0.5 font-mono text-sm leading-none font-semibold', droppedFramesClass]}>
                  {sampling
                    ? <span aria-hidden="true" class="skeleton block h-3.5 w-10 rounded" />
                    : (
                        <>
                          <span>{stats?.droppedFrames === undefined ? '—' : stats.droppedFrames}</span>
                          {stats?.droppedFrames !== undefined && <span class="text-[10px] font-normal text-white/50">帧</span>}
                        </>
                      )}
                </dd>
              </div>
            </dl>

            <dl class="space-y-1.5">
              {timings.map(({ label, value }) => (
                <div key={label} class="space-y-1">
                  <div class="flex items-baseline justify-between gap-3">
                    <dt class="text-[11px] text-white/70">{label}</dt>
                    <dd class="font-mono text-[11px] font-medium text-white">
                      {formatMs(value)}
                    </dd>
                  </div>
                  <div aria-hidden="true" class="h-1 w-full overflow-hidden rounded-full bg-white/10">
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
