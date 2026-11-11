import type { PropType } from 'vue'
import type { SeekFeedback } from '../../hooks/useSeekFeedback'
import { computed, defineComponent } from 'vue'
import styles from './style.module.css'

export default defineComponent({
  props: { feedback: { type: [Object, null] as PropType<SeekFeedback | null>, required: true } },
  setup(props) {
    const value = computed(() => props.feedback?.kind === 'rate' ? props.feedback.rate : Number((props.feedback?.seconds ?? 0).toFixed(1)))
    const unit = computed(() => props.feedback?.kind === 'rate' ? '×' : '秒')
    const label = computed(() => props.feedback?.kind === 'rate' ? `快速播放 ${value.value} 倍` : `${props.feedback?.direction === 'forward' ? '快进' : '快退'} ${value.value} 秒`)
    return () => (
      <div class="pointer-events-none absolute inset-0 overflow-hidden" aria-live="polite" aria-atomic="true">
        {props.feedback
          ? (
              <div key={props.feedback.sequence} class={[styles['seek-feedback'], 'absolute top-1/2 flex h-1/2 w-[8%] min-w-14 -translate-y-1/2 items-center justify-center text-white transition-[opacity,transform] duration-200 motion-reduce:transition-none', props.feedback.direction === 'forward' ? 'right-0' : 'left-0']} style={{ opacity: props.feedback.fading ? 0 : 1 }} data-direction={props.feedback.direction} data-fading={props.feedback.fading} role="status" aria-label={label.value}>
                <div class={[styles['seek-content'], 'flex flex-col items-center gap-1']}>
                  <div class={[styles['seek-arrows'], 'flex gap-px', props.feedback.direction === 'backward' ? 'rotate-180' : '']} aria-hidden="true">
                    {[1, 2, 3].map(index => (
                      <svg key={index} class={styles['seek-arrow']} style={{ animationDelay: `${(index - 1) * 100}ms` }} viewBox="0 0 13 16" focusable="false">
                        <path d="M 1.5 2 L 11.5 8 L 1.5 14 Z" fill="currentColor" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" />
                      </svg>
                    ))}
                  </div>
                  <span class="inline-flex items-baseline justify-center gap-1 text-[13px] leading-4 font-medium tabular-nums">
                    <span>{value.value}</span>
                    <span class="text-[11px]">{unit.value}</span>
                  </span>
                </div>
              </div>
            )
          : null}
      </div>
    )
  },
})
