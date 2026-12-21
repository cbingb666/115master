import { Core } from '@115master/drive115'
import { computed, shallowRef } from 'vue'
import { drive115, handleDrive115Error } from '@/utils/drive115Instance'

export interface HistoryAccount {
  readonly uid: string
  readonly signal: AbortSignal
}

export const historyAccount = shallowRef<HistoryAccount>()
export const historyProgress = shallowRef<{
  uid: string
  pickCode: string
  seconds: number
  done: boolean
  watchedAt: number
}>()

const session = shallowRef(new AbortController())
export const historySessionSignal = computed(() => session.value.signal)
let latest: Promise<HistoryAccount | undefined> | undefined

/** 只等待本页已经发起的账号核验，不补发请求。 */
export function pendingHistoryAccount() {
  return latest
}

const RESET_KEY = '115_master_history_reset'

function notifyOtherTabs() {
  try {
    localStorage.setItem(RESET_KEY, '1')
    localStorage.removeItem(RESET_KEY)
  }
  catch {}
}

export function onHistoryStorage(event: StorageEvent) {
  if (event.key === RESET_KEY && event.newValue)
    invalidate()
}

function invalidate(uid?: string) {
  const previous = session.value
  latest = undefined
  historyProgress.value = undefined
  const next = new AbortController()
  historyAccount.value = uid ? { uid, signal: next.signal } : undefined
  previous.abort()
  session.value = next
}

export function clearHistoryAccount(): void {
  invalidate()
  notifyOtherTabs()
}

export async function readUid(signal: AbortSignal) {
  const res = await drive115.user.getUserAq({}, { signal, silentGlobalError: true })
  const uid: unknown = res.state === true && (res.code ?? 0) === 0 ? res.data?.uid : undefined
  if (typeof uid === 'number' && Number.isSafeInteger(uid) && uid > 0)
    return String(uid)
  if (typeof uid === 'string' && /^[1-9]\d*$/.test(uid))
    return uid
}

/** 只有本次核验成功才能授权读写。暂时无法确认时，保留原播放会话。 */
export function verifyHistoryAccount(onLimited?: (delay?: number) => void): Promise<HistoryAccount | undefined> {
  const { signal } = session.value
  const check: Promise<HistoryAccount | undefined> = readUid(signal).then(async (uid) => {
    if (signal.aborted || !uid)
      return
    if (check !== latest) {
      const account = await latest
      return !signal.aborted && account?.uid === uid ? account : undefined
    }
    if (!historyAccount.value) {
      historyAccount.value = { uid, signal }
    }
    else if (historyAccount.value.uid !== uid) {
      invalidate(uid)
      notifyOtherTabs()
    }
    return historyAccount.value
  }, (error: unknown) => {
    if (!signal.aborted && error instanceof Core.Drive115Error && error.code === Core.Drive115ErrorCode.RateLimited)
      onLimited?.(error.retryAfterMs)
    if (!signal.aborted && check === latest && error instanceof Core.Drive115Error
      && (error.action === 'relogin' || error.action === 'verify')) {
      handleDrive115Error(Core.toResult(error))
    }
    return undefined
  })
  latest = check
  return check
}
