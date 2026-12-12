import type { PlayerContext } from './usePlayerProvide'
import { computed, shallowRef } from 'vue'

export function usePlayerAudio(ctx: Pick<PlayerContext, 'playerCore' | 'hud' | 'logger'>) {
  const restoringCore = shallowRef<PlayerContext['playerCore']['value']>()
  const restoring = computed(() => !!restoringCore.value && restoringCore.value === ctx.playerCore.value)

  async function toggleMute(showHud = false) {
    const core = ctx.playerCore.value
    if (!core || restoring.value)
      return

    if (!core.isSuspended) {
      core.toggleMute()
      if (showHud)
        ctx.hud?.showMute()
      return
    }

    restoringCore.value = core
    try {
      await core.resumeSuspended()
      if (ctx.playerCore.value === core && !core.isSuspended)
        ctx.hud?.showResumeSuspended()
    }
    catch (error) {
      ctx.logger.error('恢复播放器音频失败', error)
    }
    finally {
      if (restoringCore.value === core)
        restoringCore.value = undefined
    }
  }

  return { restoring, toggleMute }
}
