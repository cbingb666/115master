import { defineComponent } from 'vue'
import { usePlayerContext } from '@/components/XPlayer/hooks/usePlayerProvide'
import { formatTime } from '@/components/XPlayer/utils/time'

export default defineComponent({
  setup() {
    const { playerCore } = usePlayerContext()
    return () => (
      <div class="text-base-content app-font-time flex h-11 w-44 flex-none items-center justify-center px-2 text-[17px] font-medium tracking-tight whitespace-nowrap select-none" data-canplay={playerCore.value?.canplay}>
        {formatTime(playerCore.value?.currentTime)}
        {' / '}
        {formatTime(playerCore.value?.duration)}
      </div>
    )
  },
})
