import { Button } from '@115master/ui'
import { computed, defineComponent } from 'vue'
import { usePlayerContext } from '../../hooks/usePlayerProvide'
import PlayIcon from '../PlayIcon'
import styles from './style.module.css'

export default defineComponent({
  setup() {
    const { loading, playerCore, progressBar } = usePlayerContext()
    const ready = computed(() => {
      const core = playerCore.value
      if (!core)
        return false
      if (core.manualStart === 'ready')
        return true
      if (!core.canplay)
        return false
      return loading ? !loading.visible.value : !core.isLoading
    })
    const paused = computed(() => playerCore.value?.paused ?? true)
    const label = computed(() => ready.value ? paused.value ? '已暂停' : '正在播放' : '')
    return () => (
      <div data-app-player-play-animation="" class="pointer-events-none absolute inset-0 m-auto size-20">
        <span class="sr-only" role="status" aria-label="播放状态" aria-atomic="true">{label.value}</span>
        {ready.value && !progressBar.isDragging.value && !progressBar.isSeeking.value && (
          <>
            <div data-app-player-playback="" class={[styles.playback, 'flex size-full items-center justify-center rounded-full bg-black/30 text-white drop-shadow-xs/60']} data-paused={paused.value} aria-hidden="true">
              <PlayIcon paused={paused.value} class="size-[61.8%]" />
            </div>
            {paused.value && (
              <Button
                variant="ghost"
                shape="circle"
                class="pointer-events-auto absolute inset-0 size-full p-0 text-white"
                aria-label="播放"
                onClick={() => playerCore.value?.togglePlay()}
              />
            )}
          </>
        )}
      </div>
    )
  },
})
