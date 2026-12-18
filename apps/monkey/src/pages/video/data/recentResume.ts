import type { XPlayerExposed } from '@115master/player-ui'
import type { Ref } from 'vue'
import type { RecentIntent } from './recentIntent'
import { shallowRef, watch } from 'vue'
import { historyAccount, verifyHistoryAccount } from './historyAccount'

const notices = {
  failed: '读取进度失败，原进度保留。可从头播放。',
  timeout: '自动恢复超时，可手动选择播放位置。',
  unverified: '暂时无法确认账号，未自动恢复进度。',
}

export function createRecentResume(intent: RecentIntent, player: Ref<XPlayerExposed | undefined>, restored: (seconds: number) => void) {
  const showPrompt = shallowRef(intent.mode === 'prompt')
  const seconds = shallowRef<number>()
  let phase: 'waiting' | 'checking' | 'closed' = intent.mode === 'continue' ? 'waiting' : 'closed'
  let timer: ReturnType<typeof setTimeout>
  let stop: (() => void) | undefined

  function stopWaitingForResume() {
    phase = 'closed'
    clearTimeout(timer)
    stop?.()
  }

  function cancel(reason?: keyof typeof notices) {
    if (phase === 'closed')
      return
    stopWaitingForResume()
    showPrompt.value = true
    if (reason && intent.account === historyAccount.value && !intent.account.signal.aborted)
      player.value?.showHud({ key: 'recent-resume', title: notices[reason], duration: 4000 })
  }

  function read(time: number | undefined) {
    if (time === undefined || !Number.isFinite(time) || time <= 0)
      cancel()
    else
      seconds.value = time
  }

  if (phase === 'waiting') {
    timer = setTimeout(() => cancel('timeout'), Math.max(0, intent.deadline - Date.now()))
    stop = watch([() => player.value?.resumeState, seconds], async ([state, time]) => {
      if (state === 'cancelled')
        return cancel()
      if (state !== 'ready' || time === undefined || phase !== 'waiting')
        return
      phase = 'checking'
      const account = await verifyHistoryAccount().catch(() => undefined)
      const target = player.value
      if (phase !== 'checking' || target?.resumeState !== 'ready')
        return cancel()
      if (Date.now() >= intent.deadline)
        return cancel('timeout')
      if (account !== intent.account || historyAccount.value !== account || account.signal.aborted)
        return cancel('unverified')
      if (target.duration - time <= 5)
        return cancel()

      stopWaitingForResume()
      const result = await target.seekTo(time).catch(() => 'cancelled')
      if (result === 'completed' && !account.signal.aborted && historyAccount.value === account)
        restored(time)
      else
        showPrompt.value = true
    }, { flush: 'sync' })
  }

  return { showPrompt, read, cancel }
}
