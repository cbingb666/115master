import type { Ref } from 'vue'
import type { DriveRating } from '@/app/driveRatings'
import type { FileScore } from '@/utils/fileScore'
import { ref, watch } from 'vue'
import { drive115 } from '@/utils/drive115Instance'
import { normalizeFileScore } from '@/utils/fileScore'

import { historyAccount, historySessionSignal, pendingHistoryAccount } from './historyAccount'
import { historyPrivacy, privateResponse } from './historyPrivacy'

export function useDataFileScore(fileId: Readonly<Ref<string | undefined>>, getPickCode?: () => string | undefined) {
  const score = ref<FileScore>()
  const loading = ref(false)
  let request: AbortController | undefined

  async function load(id: string, signal: AbortSignal) {
    const session = historySessionSignal.value
    const pickCode = getPickCode?.()
    try {
      const result = await drive115.file.getFileInfo({ cid: id }, signal)
      if (privateResponse(result)) {
        const account = historyAccount.value ?? await pendingHistoryAccount()
        if (account && !session.aborted && account.signal === session)
          historyPrivacy(account).revokeResponse({ fid: id, pickCode }, result, 'file')
        return
      }
      const reported = result.data?.score
      if (!signal.aborted && result.state && reported !== undefined)
        score.value = normalizeFileScore(reported)
    }
    catch {
      if (!signal.aborted)
        score.value = undefined
    }
    finally {
      if (!signal.aborted)
        loading.value = false
    }
  }

  watch(fileId, (id, _previous, onCleanup) => {
    score.value = undefined
    loading.value = Boolean(id)
    if (!id)
      return
    const controller = new AbortController()
    request = controller
    onCleanup(() => controller.abort())
    void load(id, controller.signal)
  }, { immediate: true, flush: 'sync' })

  function apply({ id, score: confirmed }: DriveRating) {
    if (id === fileId.value) {
      request?.abort()
      score.value = confirmed
      loading.value = false
    }
  }

  return { score, loading, apply }
}
