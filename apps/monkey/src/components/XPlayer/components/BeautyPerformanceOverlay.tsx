import { defineComponent } from 'vue'
import { usePlayerContext } from '../hooks/usePlayerProvide'

function format(value: number | undefined, unit: string) {
  return value === undefined ? '—' : `${value.toFixed(1)} ${unit}`
}

export default defineComponent({
  name: 'BeautyPerformanceOverlay',

  setup() {
    const { videoBeauty } = usePlayerContext()

    return () => {
      const stats = videoBeauty.performanceStats.value
      if (!stats)
        return null

      const rows = [
        ['分辨率', stats.width && stats.height ? `${stats.width} × ${stats.height}` : '—'],
        ['播放帧率', format(stats.playbackFps, 'fps')],
        ['处理帧率', format(stats.processedFps, 'fps')],
        ['区间丢帧', stats.droppedFrames === undefined ? '—' : `${stats.droppedFrames} 帧`],
        ['皮肤后端', videoBeauty.delegate.value ?? '—'],
        ['皮肤分割', format(stats.segmentationMs, 'ms')],
        ['渲染提交', format(stats.submissionMs, 'ms')],
      ]
      if (videoBeauty.mode.value === 'gan' && videoBeauty.ganStatus.value === 'ready') {
        rows.push(
          ['GAN 推理', format(stats.ganInferenceMs, 'ms')],
          ['GAN 取帧至提交', format(stats.ganFrameMs, 'ms')],
        )
      }
      const status = stats.paused ? '已暂停' : stats.playbackFps === undefined ? '采样中' : ''

      return (
        <section aria-label="美颜性能统计" class="ui-surface-overlay rounded-box pointer-events-none absolute top-16 right-4 px-3 py-2 text-xs leading-4 tabular-nums">
          <div class="mb-1 flex items-center justify-between gap-4">
            <h2 class="font-semibold">美颜性能</h2>
            {status && <span class="opacity-75">{status}</span>}
          </div>
          <dl class="grid gap-y-0.5">
            {rows.map(([label, value]) => (
              <div key={label} class="flex justify-between gap-5">
                <dt class="opacity-75">{label}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
        </section>
      )
    }
  },
})
