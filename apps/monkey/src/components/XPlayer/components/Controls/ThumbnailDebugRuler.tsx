import type { PropType } from 'vue'
import type { ThumbnailDebugSnapshot, ThumbnailSampleState } from '../../types'
import { computed, defineComponent } from 'vue'

const states = {
  idle: { label: '未请求', color: 'bg-white/40', tick: 'h-1.5' },
  predicted: { label: '预测待取', color: 'bg-accent', tick: 'h-2' },
  prefetching: { label: '预测生成', color: 'bg-info', tick: 'h-3' },
  background: { label: '全片生成', color: 'bg-primary', tick: 'h-3' },
  foreground: { label: '前台生成', color: 'bg-secondary', tick: 'h-4' },
  cancelling: { label: '取消中', color: 'bg-warning', tick: 'h-2.5 rounded-full' },
  cached: { label: '已缓存', color: 'bg-success', tick: 'h-2.5' },
  failed: { label: '失败', color: 'bg-error', tick: 'h-4 rounded-full' },
} satisfies Record<ThumbnailSampleState, { label: string, color: string, tick: string }>

export default defineComponent({
  name: 'ThumbnailDebugRuler',
  props: {
    snapshot: { type: Object as PropType<ThumbnailDebugSnapshot>, required: true },
    timelineDuration: Number,
  },
  setup(props) {
    const legend = computed(() => Object.entries(states).map(([state, style]) => ({
      ...style,
      state,
      count: props.snapshot.samples.filter(sample => sample.state === state).length,
    })))
    const duration = computed(() => props.timelineDuration && props.timelineDuration > 0 ? props.timelineDuration : props.snapshot.duration)
    const percent = (time: number) => `${time / duration.value * 100}%`
    const seconds = (time: number) => Number(time.toFixed(2))

    return () => (
      <div
        role="group"
        aria-label="预览图采样刻度"
        class="pointer-events-none min-w-0 rounded bg-black/85 pb-2 text-[10px] leading-4 text-white"
      >
        <div class="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 px-2 text-white/80">
          <span>
            {props.snapshot.samples.length}
            {' '}
            个采样点
          </span>
          {props.snapshot.prediction && (
            <span class="tabular-nums">
              预测
              {' '}
              {seconds(props.snapshot.prediction.first)}
              ～
              {seconds(props.snapshot.prediction.last)}
              s · 中心
              {' '}
              {seconds(props.snapshot.prediction.center)}
              s
            </span>
          )}
        </div>
        <div
          role="img"
          aria-label={legend.value.map(item => `${item.label} ${item.count}`).join('，')}
          class="relative my-1 h-5 overflow-hidden border-b border-white/25"
        >
          {props.snapshot.prediction && (
            <>
              <div
                aria-hidden="true"
                class="border-accent/80 bg-accent/15 absolute inset-y-0 border-x"
                style={{ left: percent(props.snapshot.prediction.first), right: percent(duration.value - props.snapshot.prediction.last) }}
              />
              <div
                aria-hidden="true"
                class="absolute inset-y-0 w-px bg-white/75"
                style={{ left: percent(props.snapshot.prediction.center) }}
              />
            </>
          )}
          {props.snapshot.samples.map(sample => (
            <span
              key={sample.time}
              aria-hidden="true"
              data-app-thumbnail-sample={sample.time}
              data-state={sample.state}
              class={['absolute bottom-0 w-0.5 -translate-x-1/2', states[sample.state].color, states[sample.state].tick]}
              style={{ left: percent(sample.time) }}
            />
          ))}
        </div>
        <div class="flex flex-wrap gap-x-3 gap-y-0.5 px-2 sm:gap-x-4">
          {legend.value.map(item => (
            <span key={item.state} class="inline-flex items-center gap-1 whitespace-nowrap tabular-nums">
              <span aria-hidden="true" class={['inline-block h-2 w-1.5', item.color]} />
              <span>
                {item.label}
                {' '}
                {item.count}
              </span>
            </span>
          ))}
        </div>
      </div>
    )
  },
})
