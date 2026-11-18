import type { Drive115 } from '@115master/drive115'
import type { Ref } from 'vue'
import { Core } from '@115master/drive115'
import { computed, onScopeDispose, shallowRef, watch } from 'vue'

export interface OfflineTask {
  hash: string
  name: string
  directoryId: string | null
  size: number | null
  percent: number | null
  rate: number | null
  status: number | null
  move: number | null
  moveCount: number | null
  displayStatus: string | null
  statusText: string | null
  displayPercent: number | null
}

export function offlineTaskCategory(task: OfflineTask): 'active' | 'pending-save' | 'completed' | 'failed' | 'unknown' {
  if (task.displayStatus === 'failed' || task.displayStatus === 'forbidden' || (task.status === 2 && task.move === -1))
    return 'failed'
  if (task.status === 1 && task.displayStatus === 'downloading')
    return 'active'
  if (task.displayStatus && (task.displayStatus !== 'finished' || task.status !== 2))
    return 'unknown'
  if (task.status === 1 || task.status === 4)
    return 'active'
  if (task.status === -1)
    return 'failed'
  if (task.status === 2)
    return task.move === 1 ? 'completed' : 'pending-save'
  return 'unknown'
}

export type OfflineCategory = 'active' | 'completed' | 'failed' | 'all'

const filters = { active: 12, completed: 11, failed: 9 } as const

export interface OfflinePage {
  category: OfflineCategory
  page: number
  pageCount: number | null
  count: number | null
  tasks: readonly OfflineTask[]
}

export type OfflineRead
  = | { kind: 'idle' }
    | { kind: 'loading', requestedPage: number, previous: OfflinePage | null }
    | { kind: 'ready', page: OfflinePage }
    | { kind: 'error', requestedPage: number, previous: OfflinePage | null, message: string, stale: boolean }

export type OfflineMutation
  = | { kind: 'idle' }
    | { kind: 'pending', hashes: readonly string[] }
    | { kind: 'retry-rejected', hash: string, message: string }
    | { kind: 'error', message: string, uncertain: boolean }

type Client = Drive115['offline']

interface OfflinePort {
  getOfflineTaskLists: (...args: Parameters<Client['getOfflineTaskLists']>) => Promise<unknown>
  getOfflineSpace: (...args: Parameters<Client['getOfflineSpace']>) => Promise<unknown>
  postOfflineTaskDel: (...args: Parameters<Client['postOfflineTaskDel']>) => Promise<unknown>
  postOfflineTaskRestart: (...args: Parameters<Client['postOfflineTaskRestart']>) => Promise<unknown>
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function finite(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function nonnegative(value: unknown): number | null {
  const number = finite(value)
  return number !== null && number >= 0 ? number : null
}

function integer(value: unknown): number | null {
  const number = finite(value)
  return number !== null && Number.isSafeInteger(number) ? number : null
}

function percentage(value: unknown): number | null {
  const number = nonnegative(value)
  return number !== null && number <= 100 ? number : null
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value : null
}

function message(value: unknown, fallback: string): string {
  if (value instanceof Error && value.message)
    return value.message
  if (isRecord(value))
    return text(value.message) ?? fallback
  return fallback
}

function success(value: unknown, fallback: string): Record<string, unknown> {
  if (!isRecord(value) || value.state !== true)
    throw new Error(message(value, fallback))
  return value
}

function parseTask(value: unknown): OfflineTask {
  if (!isRecord(value))
    throw new Error('离线任务缺少有效标识，请刷新后重试')
  const hash = text(value.info_hash)
  if (hash === null)
    throw new Error('离线任务缺少有效标识，请刷新后重试')
  const moveCount = integer(value.move_count)
  return {
    hash,
    name: text(value.name) ?? '未命名任务',
    directoryId: text(value.file_id),
    size: nonnegative(value.size),
    percent: percentage(value.percentDone),
    rate: nonnegative(value.rateDownload),
    status: integer(value.status),
    move: integer(value.move),
    moveCount: moveCount !== null && moveCount >= 0 ? moveCount : null,
    displayStatus: text(value.display_status),
    statusText: text(value.status_text),
    displayPercent: percentage(value.display_percent),
  }
}

function parsePage(value: unknown, requestedPage: number, category: OfflineCategory): OfflinePage {
  const raw = success(value, '未能加载离线任务，请重试')
  const page = integer(raw.page)
  if (page === null || page < 1 || page !== requestedPage || !Array.isArray(raw.tasks))
    throw new Error('离线任务分页信息无法确认，请刷新后重试')
  const pages = raw.page_count === undefined || raw.page_count === null ? null : integer(raw.page_count)
  if ((raw.page_count !== undefined && raw.page_count !== null && pages === null) || (pages !== null && pages < 0))
    throw new Error('离线任务分页信息无法确认，请刷新后重试')
  const tasks = raw.tasks.map(parseTask)
  if (new Set(tasks.map(task => task.hash)).size !== tasks.length)
    throw new Error('离线任务标识重复，请刷新后重试')
  if (pages === 0 && tasks.length)
    throw new Error('离线任务分页信息无法确认，请刷新后重试')
  const count = integer(raw.count)
  if (!tasks.length && count !== null && count > 0 && (pages === null || page <= Math.max(1, pages)))
    throw new Error(`第 ${page} 页未返回任务，与接口分页信息不一致。请刷新后重试。`)
  return {
    category,
    page,
    pageCount: pages === 0 && page === 1 ? 1 : pages,
    count: count !== null && count >= 0 ? count : null,
    tasks,
  }
}

/** Load tasks per account. Retry and removal share a write lock. Removal keeps files. */
export function useOfflineTasks({ account, enabled, offline }: {
  account: Readonly<Ref<string>>
  enabled: Readonly<Ref<boolean>>
  offline: OfflinePort
}) {
  const read = shallowRef<OfflineRead>({ kind: 'idle' })
  const mutation = shallowRef<OfflineMutation>({ kind: 'idle' })
  const notice = shallowRef('')
  const writing = shallowRef(false)
  const category = shallowRef<OfflineCategory>('active')
  let epoch = 0
  let request = 0
  let disposed = false
  let dirty = false
  let uncertain = false

  function accepted(): OfflinePage | null {
    const state = read.value
    return state.kind === 'ready' ? state.page : state.kind === 'idle' ? null : state.previous
  }

  function live(session: number) {
    return !disposed && session === epoch && enabled.value && !!account.value
  }

  async function load(page: number, afterMutation = false): Promise<boolean> {
    if (disposed || !enabled.value || !account.value || (!afterMutation && writing.value) || !Number.isSafeInteger(page) || page < 1)
      return false
    const session = epoch
    const id = ++request
    const selection = category.value
    const acceptedPage = accepted()
    const previous = acceptedPage?.category === selection ? acceptedPage : null
    let targetPage = page
    read.value = { kind: 'loading', requestedPage: page, previous }
    const current = () => live(session) && id === request && category.value === selection
    const query = (page: number) => selection === 'all' ? { page } : { page, stat: filters[selection] }
    try {
      let result = parsePage(await offline.getOfflineTaskLists(query(page)), page, selection)
      if (!current())
        return false
      if (result.pageCount !== null && result.page > result.pageCount) {
        if (result.tasks.length)
          throw new Error('离线任务分页信息无法确认，请刷新后重试')
        const lastPage = Math.max(1, result.pageCount)
        targetPage = lastPage
        result = parsePage(await offline.getOfflineTaskLists(query(lastPage)), lastPage, selection)
        if (!current())
          return false
        if (result.pageCount !== null && result.page > result.pageCount)
          throw new Error('离线任务分页信息发生变化，请刷新后重试')
      }
      read.value = { kind: 'ready', page: result }
      dirty = false
      uncertain = false
      if (!afterMutation)
        notice.value = ''
      if (mutation.value.kind === 'error' || mutation.value.kind === 'retry-rejected')
        mutation.value = { kind: 'idle' }
      return true
    }
    catch (failure) {
      if (current()) {
        read.value = {
          kind: 'error',
          requestedPage: targetPage,
          previous,
          message: message(failure, '未能加载离线任务，请重试'),
          stale: dirty,
        }
      }
      return false
    }
  }

  async function refresh() {
    await load(accepted()?.page ?? 1)
  }

  async function goToPage(page: number) {
    await load(page)
  }

  async function setCategory(selection: OfflineCategory) {
    if (writing.value || disposed || selection === category.value)
      return
    category.value = selection
    ++request
    read.value = { kind: 'idle' }
    notice.value = ''
    if (mutation.value.kind === 'retry-rejected' || (mutation.value.kind === 'error' && !mutation.value.uncertain))
      mutation.value = { kind: 'idle' }
    await load(1)
  }

  async function remove(snapshot: OfflinePage, hashes: readonly string[]): Promise<boolean> {
    const readState = read.value
    if (writing.value || uncertain || dirty || readState.kind === 'loading' || !live(epoch) || snapshot !== accepted() || snapshot.category !== category.value)
      return false
    const selected = [...new Set(hashes)]
    if (!selected.length || selected.some(hash => !snapshot.tasks.some(task => task.hash === hash)))
      return false

    const session = epoch
    ++request
    writing.value = true
    mutation.value = { kind: 'pending', hashes: selected }
    notice.value = ''
    let sent = false
    let rejected = false
    try {
      const signature = success(await offline.getOfflineSpace(), '未能授权移除任务，请稍后重试')
      if (!live(session))
        return false
      const sign = text(signature.sign)
      const time = integer(signature.time)
      if (sign === null || time === null || time < 0)
        throw new Error('未能取得有效的任务授权，请稍后重试')
      const data: Parameters<Client['postOfflineTaskDel']>[0] = { sign, time, flag: 0 }
      selected.forEach((hash, index) => {
        data[`hash[${index}]`] = hash
      })
      sent = true
      const result = await offline.postOfflineTaskDel(data)
      if (!live(session))
        return false
      if (isRecord(result) && result.state === false) {
        rejected = true
        throw new Error(message(result, '移除任务失败，请稍后重试'))
      }
      success(result, '无法确认任务移除结果，请刷新后核对')
      dirty = true
      const refreshed = await load(snapshot.page, true)
      if (!live(session))
        return false
      notice.value = refreshed
        ? `已移除 ${selected.length} 条任务，已保存文件保留。`
        : '任务已移除，但列表尚未更新。请刷新后继续操作。'
      return true
    }
    catch (failure) {
      if (live(session)) {
        uncertain = sent && !rejected
        mutation.value = {
          kind: 'error',
          uncertain,
          message: uncertain
            ? '移除结果尚未确认，请刷新列表核对后再操作。'
            : message(failure, '移除任务失败，请稍后重试'),
        }
      }
      return false
    }
    finally {
      writing.value = false
      if (live(session) && mutation.value.kind === 'pending')
        mutation.value = { kind: 'idle' }
      if (!disposed && session !== epoch && enabled.value && account.value)
        void load(accepted()?.page ?? 1)
    }
  }

  async function retry(snapshot: OfflinePage, hash: string): Promise<boolean> {
    const task = snapshot.tasks.find(task => task.hash === hash)
    if (writing.value || uncertain || dirty || read.value.kind === 'loading' || !live(epoch)
      || snapshot !== accepted() || snapshot.category !== category.value || !task || offlineTaskCategory(task) !== 'failed') {
      return false
    }

    const session = epoch
    ++request
    writing.value = true
    mutation.value = { kind: 'pending', hashes: [hash] }
    notice.value = ''
    try {
      const result = await offline.postOfflineTaskRestart({ info_hash: hash })
      if (!live(session))
        return false
      if (isRecord(result) && result.state === false) {
        mutation.value = {
          kind: 'retry-rejected',
          hash,
          message: message(result, '115 拒绝了重试请求'),
        }
        return false
      }
      success(result, '无法确认重试结果，请刷新任务列表查看')
      dirty = true
      const refreshed = await load(snapshot.page, true)
      if (!live(session))
        return false
      notice.value = refreshed
        ? '任务已重新开始，可在进行中查看进度。'
        : '已提交重试，但列表尚未更新。请刷新后继续操作。'
      return true
    }
    catch (failure) {
      if (live(session)) {
        uncertain = !(failure instanceof Core.Drive115Error && (failure.action === 'relogin' || failure.action === 'verify'))
        mutation.value = {
          kind: 'error',
          uncertain,
          message: uncertain
            ? `${message(failure, '重试请求未完成')}。无法确认重试结果，请刷新列表后再操作。`
            : message(failure, '重试任务失败，请稍后重试'),
        }
      }
      return false
    }
    finally {
      writing.value = false
      if (live(session) && mutation.value.kind === 'pending')
        mutation.value = { kind: 'idle' }
      if (!disposed && session !== epoch && enabled.value && account.value)
        void load(accepted()?.page ?? 1)
    }
  }

  watch([account, enabled], ([uid, open], previous) => {
    ++epoch
    ++request
    const changedAccount = !previous || uid !== previous[0]
    if (changedAccount) {
      category.value = 'active'
      read.value = { kind: 'idle' }
      mutation.value = { kind: 'idle' }
      notice.value = ''
      dirty = false
      uncertain = false
    }
    else if (!open && writing.value) {
      // A dismissed write can still reach the server. Refresh before using its cached page.
      dirty = true
      mutation.value = { kind: 'idle' }
    }
    if (uid && open && !writing.value)
      void load(accepted()?.page ?? 1)
  }, { immediate: true, flush: 'sync' })

  onScopeDispose(() => {
    disposed = true
    ++epoch
    ++request
  })

  return {
    read: computed(() => read.value),
    mutation: computed(() => mutation.value),
    busy: computed(() => writing.value || read.value.kind === 'loading'),
    notice: computed(() => notice.value),
    category: computed(() => category.value),
    refresh,
    goToPage,
    setCategory,
    remove,
    retry,
  }
}
