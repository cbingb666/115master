import { PlayerCoreType } from '@115master/player-session'
import { defineComponent, Teleport } from 'vue'
import { usePlayerContext } from '../../hooks/usePlayerProvide'
import styles from './style.module.css'

export function LoadingAnimation({ label, bandwidth, fadeIn }: { label: string, bandwidth?: number, fadeIn?: boolean }) {
  return (
    <div class={['pointer-events-none absolute top-1/2 left-1/2 flex -translate-x-1/2 -translate-y-1/2 flex-col items-center gap-2 drop-shadow-xl/30', fadeIn && styles['loading-fade-in']]}>
      <div class="inline-flex items-center justify-between gap-2.5" role="status" aria-label={label}>
        <span aria-hidden="true" class={['h-2.5 w-2.5 rounded-full bg-white', styles['loading-dot-bounce'], styles['loading-dot-delay-1']]} />
        <span aria-hidden="true" class={['h-2.5 w-2.5 rounded-full bg-white', styles['loading-dot-bounce'], styles['loading-dot-delay-2']]} />
        <span aria-hidden="true" class={['h-2.5 w-2.5 rounded-full bg-white', styles['loading-dot-bounce'], styles['loading-dot-delay-3']]} />
      </div>
      {bandwidth !== undefined && (
        <div class="text-sm font-semibold text-white">
          {bandwidth}
          {' '}
          Mbps/s
        </div>
      )}
    </div>
  )
}

export default defineComponent({
  setup() {
    const { loading, pictureInPicture, playerCore } = usePlayerContext()
    return () => {
      if (!loading.visible.value)
        return null

      const host = pictureInPicture.overlayHost.value
      const switching = loading.switching.value
      const core = playerCore.value
      const bandwidth = !switching && core?.type === PlayerCoreType.AvPlayer
        ? core.stats?.bandwidth ?? 0
        : 0
      const animation = (
        <LoadingAnimation
          label={switching ? '正在切换播放方式' : '正在缓冲'}
          bandwidth={bandwidth > 0 ? Math.round(bandwidth / 1024 / 1024 * 100) / 100 : undefined}
          fadeIn={loading.delayed.value}
        />
      )
      return host ? <Teleport to={host}>{animation}</Teleport> : animation
    }
  },
})
