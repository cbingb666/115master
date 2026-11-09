import { defineComponent } from 'vue'
import { usePlayerContext } from '@/components/XPlayer/hooks/usePlayerProvide'
import { formatTime } from '@/components/XPlayer/utils/time'
import { clsx } from '@/utils/clsx'

const styles = clsx({
  root: [
    'flex flex-none items-center justify-center whitespace-nowrap select-none',
    'px-2',
    'h-11 w-44',
    'text-[17px]',
    'text-base-content',
    'tracking-tight',
    'font-medium',
    'app-font-time',
  ],
})

export default defineComponent({
  setup() {
    const { playerCore } = usePlayerContext()
    return () => (
      <div class={styles.root} data-canplay={playerCore.value?.canplay}>
        {formatTime(playerCore.value?.currentTime)}
        {' / '}
        {formatTime(playerCore.value?.duration)}
      </div>
    )
  },
})
