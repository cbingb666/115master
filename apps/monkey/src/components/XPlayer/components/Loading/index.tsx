import { defineComponent } from 'vue'
import { PlayerCoreType } from '@/components/XPlayer/hooks/playerCore/types'
import { usePlayerContext } from '@/components/XPlayer/hooks/usePlayerProvide'
import styles from './style.module.css'

export default defineComponent({
  props: {
    label: { type: String, default: '正在缓冲' },
    showBandwidth: { type: Boolean, default: true },
  },
  setup(props) {
    const { playerCore } = usePlayerContext()
    return () => (
      <div class="absolute top-1/2 left-1/2 flex -translate-x-1/2 -translate-y-1/2 flex-col items-center gap-2 drop-shadow-xl/30">
        <div class="inline-flex items-center justify-between gap-2.5" role="status" aria-label={props.label}>
          <span aria-hidden="true" class={['h-2.5 w-2.5 rounded-full bg-white', styles['loading-dot-bounce'], styles['loading-dot-delay-1']]} />
          <span aria-hidden="true" class={['h-2.5 w-2.5 rounded-full bg-white', styles['loading-dot-bounce'], styles['loading-dot-delay-2']]} />
          <span aria-hidden="true" class={['h-2.5 w-2.5 rounded-full bg-white', styles['loading-dot-bounce'], styles['loading-dot-delay-3']]} />
        </div>
        {props.showBandwidth && playerCore.value?.type === PlayerCoreType.AvPlayer && (playerCore.value.stats?.bandwidth ?? 0) > 0
          ? (
              <div class="text-sm font-semibold text-white">
                {Math.round((playerCore.value.stats?.bandwidth ?? 0) / 1024 / 1024 * 100) / 100}
                {' '}
                Mbps/s
              </div>
            )
          : null}
      </div>
    )
  },
})
