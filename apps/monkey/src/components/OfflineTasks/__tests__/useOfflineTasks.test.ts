import type { OfflinePage } from '../useOfflineTasks'
import { Core } from '@115master/drive115'
import { afterEach, expect, it, vi } from 'vitest'
import { effectScope, nextTick, ref } from 'vue'
import { useOfflineTasks } from '../useOfflineTasks'

const scopes: ReturnType<typeof effectScope>[] = []

afterEach(() => scopes.splice(0).forEach(scope => scope.stop()))

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((yes, no) => {
    resolve = yes
    reject = no
  })
  return { promise, resolve, reject }
}

function task(hash = 'sample-hash', status = 1, move = 0) {
  return {
    info_hash: hash,
    name: '示例任务',
    file_id: '42',
    size: 1024,
    percentDone: 25,
    rateDownload: 128,
    status,
    move,
    add_time: 1700000000,
    last_update: 1700000010,
    left_time: -1,
    peers: 3,
    url: 'magnet:?xt=urn:btih:sample',
  }
}

function page(number = 1, tasks = [task()], pages = 3) {
  return { state: true, page: number, page_count: pages, count: 7, total: 999, tasks }
}

function setup() {
  const account = ref('sample-account')
  const enabled = ref(true)
  const offline = {
    getOfflineTaskLists: vi.fn(async (_input?: { page?: number, stat?: 9 | 11 | 12 }): Promise<unknown> => page()),
    postOfflineTaskDel: vi.fn(async (_input: { [key: `hash[${number}]`]: string, flag?: 0 | 1 }): Promise<unknown> => ({ state: true })),
    postOfflineTaskRestart: vi.fn(async (_input: { info_hash: string }): Promise<unknown> => ({ state: true })),
  }
  const scope = effectScope()
  scopes.push(scope)
  const center = scope.run(() => useOfflineTasks({ account, enabled, offline }))
  if (!center)
    throw new Error('Missing effect scope')
  return { ...center, account, enabled, offline, scope }
}

async function loaded(center: ReturnType<typeof setup>) {
  await vi.waitFor(() => expect(center.read.value.kind).toBe('ready'))
  const state = center.read.value
  if (state.kind !== 'ready')
    throw new Error('Expected a loaded page')
  return state.page
}

function previous(center: ReturnType<typeof setup>): OfflinePage | null {
  const state = center.read.value
  return state.kind === 'ready' ? state.page : state.kind === 'idle' ? null : state.previous
}

it('normalizes task fields and uses count instead of undocumented total', async () => {
  const center = setup()
  const result = await loaded(center)
  expect(result).toMatchObject({ page: 1, pageCount: 3, count: 7 })
  expect(result.tasks[0]).toEqual({
    hash: 'sample-hash',
    name: '示例任务',
    directoryId: '42',
    addedAt: 1700000000000,
    size: 1024,
    percent: 25,
    rate: 128,
    status: 1,
    move: 0,
    moveCount: null,
    displayStatus: null,
    statusText: null,
    displayPercent: null,
  })
})

it('queries completed tasks globally from page one instead of filtering the current mixed page', async () => {
  const center = setup()
  await loaded(center)
  center.offline.getOfflineTaskLists.mockResolvedValueOnce(page(5, [task('recent-failure', -1)], 9))
  await center.goToPage(5)
  center.offline.getOfflineTaskLists.mockResolvedValueOnce({ ...page(1, [task('older-completed', 2, 1)], 2), count: 3 })
  await center.setCategory('completed')
  expect(center.offline.getOfflineTaskLists).toHaveBeenLastCalledWith({ page: 1, stat: 11 })
  expect(center.category.value).toBe('completed')
  expect(await loaded(center)).toMatchObject({ category: 'completed', page: 1, pageCount: 2, count: 3 })
  expect((await loaded(center)).tasks[0]?.hash).toBe('older-completed')
  center.offline.getOfflineTaskLists.mockResolvedValueOnce({ ...page(2, [task('next-completed', 2, 1)], 2), count: 3 })
  await center.goToPage(2)
  expect(center.offline.getOfflineTaskLists).toHaveBeenLastCalledWith({ page: 2, stat: 11 })
})

it('discards a late result from an earlier category and clears rows while switching', async () => {
  const center = setup()
  await loaded(center)
  const completed = deferred<unknown>()
  const failed = deferred<unknown>()
  center.offline.getOfflineTaskLists.mockReturnValueOnce(completed.promise).mockReturnValueOnce(failed.promise)
  const old = center.setCategory('completed')
  expect(previous(center)).toBeNull()
  const current = center.setCategory('failed')
  failed.resolve(page(1, [task('current-failed', -1)]))
  await current
  completed.resolve(page(1, [task('late-completed', 2, 1)]))
  await old
  expect(center.category.value).toBe('failed')
  expect((await loaded(center)).tasks[0]?.hash).toBe('current-failed')
})

it('retries a failed category query without showing rows or counts from the previous category', async () => {
  const center = setup()
  await loaded(center)
  center.offline.getOfflineTaskLists.mockRejectedValueOnce(new Error('示例分类请求失败'))
  await center.setCategory('completed')
  expect(center.read.value).toMatchObject({ kind: 'error', previous: null, requestedPage: 1 })
  center.offline.getOfflineTaskLists.mockResolvedValueOnce(page(1, [task('completed-after-retry', 2, 1)]))
  await center.refresh()
  expect(center.offline.getOfflineTaskLists).toHaveBeenLastCalledWith({ page: 1, stat: 11 })
  expect((await loaded(center)).category).toBe('completed')
})

it('rejects removal consent from another category snapshot', async () => {
  const center = setup()
  const old = await loaded(center)
  center.offline.getOfflineTaskLists.mockResolvedValueOnce(page(1, [task('completed', 2, 1)]))
  await center.setCategory('completed')
  expect(await center.remove(old, ['sample-hash'])).toBe(false)
  expect(center.offline.postOfflineTaskDel).not.toHaveBeenCalled()
})

it('does not switch categories while an acknowledged removal is pending', async () => {
  const center = setup()
  const snapshot = await loaded(center)
  const deletion = deferred<unknown>()
  center.offline.postOfflineTaskDel.mockReturnValueOnce(deletion.promise)
  const removing = center.remove(snapshot, ['sample-hash'])
  await vi.waitFor(() => expect(center.offline.postOfflineTaskDel).toHaveBeenCalledOnce())
  await center.setCategory('completed')
  expect(center.category.value).toBe('active')
  deletion.resolve({ state: true })
  await removing
})

it('queries the unfiltered list only for all tasks', async () => {
  const center = setup()
  await loaded(center)
  await center.setCategory('all')
  expect(center.offline.getOfflineTaskLists).toHaveBeenLastCalledWith({ page: 1 })
  expect((await loaded(center)).category).toBe('all')
})

it('preserves display status, server explanation and display progress independently from raw progress', async () => {
  const center = setup()
  await loaded(center)
  const sample = {
    ...task('display-example', 2, -1),
    percentDone: 100,
    display_status: 'failed',
    status_text: '示例失败说明',
    display_percent: 99,
  }
  center.offline.getOfflineTaskLists.mockResolvedValueOnce(page(1, [sample]))
  await center.refresh()
  expect((await loaded(center)).tasks[0]).toMatchObject({
    status: 2,
    move: -1,
    percent: 100,
    displayStatus: 'failed',
    statusText: '示例失败说明',
    displayPercent: 99,
  })
})

it('keeps the accepted page when a reported nonempty last page returns no tasks', async () => {
  const center = setup()
  const accepted = await loaded(center)
  center.offline.getOfflineTaskLists.mockResolvedValueOnce(page(3, []))
  await center.goToPage(3)
  expect(center.read.value).toMatchObject({ kind: 'error', requestedPage: 3, previous: accepted })
  if (center.read.value.kind === 'error')
    expect(center.read.value.message).toContain('分页')
  expect(previous(center)).toBe(accepted)
})

it('keeps missing optional metadata unknown and preserves unknown status values', async () => {
  const center = setup()
  await loaded(center)
  center.offline.getOfflineTaskLists.mockResolvedValueOnce({ state: true, page: 1, tasks: [{ info_hash: 'unknown', status: 9, move: 7 }] })
  await center.refresh()
  const result = await loaded(center)
  expect(result).toMatchObject({ pageCount: null, count: null })
  expect(result.tasks[0]).toMatchObject({ hash: 'unknown', status: 9, move: 7, size: null, percent: null, directoryId: null, addedAt: null })
})

it.each([
  { raw: '1700000000', expected: 1700000000000 },
  { raw: 1700000000000, expected: 1700000000000 },
  { raw: 0, expected: null },
  { raw: -1, expected: null },
  { raw: 'invalid', expected: null },
])('normalizes add_time $raw to $expected', async ({ raw, expected }) => {
  const center = setup()
  await loaded(center)
  center.offline.getOfflineTaskLists.mockResolvedValueOnce({ ...page(1), tasks: [{ ...task('time-task'), add_time: raw }] })
  await center.refresh()
  expect((await loaded(center)).tasks[0]?.addedAt).toBe(expected)
})

it.each([
  { state: true, page: 1, tasks: null },
  { state: true, page: 1, tasks: [{}] },
  { state: true, page: 2, tasks: [] },
  { state: true, page: 1, page_count: 1.5, tasks: [] },
  { state: true, page: 1, tasks: [task(), task()] },
])('rejects malformed or mismatched pages without replacing the accepted page', async (raw) => {
  const center = setup()
  const accepted = await loaded(center)
  center.offline.getOfflineTaskLists.mockResolvedValueOnce(raw)
  await center.refresh()
  expect(center.read.value.kind).toBe('error')
  expect(previous(center)).toBe(accepted)
})

it('keeps the accepted page when the next page fails and allows retrying that target', async () => {
  const center = setup()
  const accepted = await loaded(center)
  center.offline.getOfflineTaskLists.mockRejectedValueOnce(new Error('示例请求失败'))
  await center.goToPage(2)
  expect(center.read.value).toMatchObject({ kind: 'error', requestedPage: 2, previous: accepted, stale: false })
  center.offline.getOfflineTaskLists.mockResolvedValueOnce(page(2, [task('second')]))
  await center.goToPage(2)
  expect((await loaded(center)).page).toBe(2)
})

it('lets only the newest page request replace the visible page', async () => {
  const center = setup()
  await loaded(center)
  const older = deferred<unknown>()
  const newer = deferred<unknown>()
  center.offline.getOfflineTaskLists.mockReturnValueOnce(older.promise).mockReturnValueOnce(newer.promise)
  const first = center.goToPage(2)
  const second = center.goToPage(3)
  newer.resolve(page(3, [task('newer')]))
  await second
  older.resolve(page(2, [task('older')]))
  await first
  expect((await loaded(center)).tasks[0]?.hash).toBe('newer')
})

it('refreshes the last visible category and page on reopening and resets for a new account', async () => {
  const center = setup()
  await loaded(center)
  await center.setCategory('failed')
  center.offline.getOfflineTaskLists.mockResolvedValueOnce(page(2, [task('old-page', -1)]))
  await center.goToPage(2)
  const beforeClosing = await loaded(center)

  center.enabled.value = false
  const response = deferred<unknown>()
  center.offline.getOfflineTaskLists.mockReturnValueOnce(response.promise)
  center.enabled.value = true
  expect(center.offline.getOfflineTaskLists).toHaveBeenLastCalledWith({ page: 2, stat: 9 })
  expect(previous(center)).toBe(beforeClosing)
  response.resolve(page(2, [task('refreshed-page', -1)]))
  expect((await loaded(center)).tasks[0]?.hash).toBe('refreshed-page')

  center.enabled.value = false
  center.account.value = 'another-account'
  center.enabled.value = true
  expect(center.offline.getOfflineTaskLists).toHaveBeenLastCalledWith({ page: 1, stat: 12 })
  expect(previous(center)).toBeNull()
  expect((await loaded(center)).category).toBe('active')
})

it('does not accept a previous account response after A to B to A', async () => {
  const center = setup()
  await loaded(center)
  const a = deferred<unknown>()
  const b = deferred<unknown>()
  const currentA = deferred<unknown>()
  center.offline.getOfflineTaskLists.mockReturnValueOnce(a.promise).mockReturnValueOnce(b.promise).mockReturnValueOnce(currentA.promise)
  const oldRequest = center.refresh()
  center.account.value = 'other-account'
  center.account.value = 'sample-account'
  currentA.resolve(page(1, [task('current-account')]))
  await loaded(center)
  b.resolve(page(1, [task('other-account')]))
  a.resolve(page(1, [task('stale-account')]))
  await oldRequest
  await nextTick()
  expect((await loaded(center)).tasks[0]?.hash).toBe('current-account')
})

it('deduplicates a captured page selection and sends only explicit hashes with flag zero', async () => {
  const center = setup()
  const accepted = await loaded(center)
  expect(await center.remove(accepted, ['sample-hash', 'sample-hash'])).toBe(true)
  expect(center.offline.postOfflineTaskDel).toHaveBeenCalledExactlyOnceWith({ 'flag': 0, 'hash[0]': 'sample-hash' })
})

it('rejects absent hashes, empty selections and stale confirmation snapshots', async () => {
  const center = setup()
  const old = await loaded(center)
  expect(await center.remove(old, [])).toBe(false)
  expect(await center.remove(old, ['not-on-this-page'])).toBe(false)
  await center.refresh()
  expect(await center.remove(old, ['sample-hash'])).toBe(false)
  expect(center.offline.postOfflineTaskDel).not.toHaveBeenCalled()
})

it.each(['close', 'account', 'dispose'])('ignores a late deletion response after %s', async (change) => {
  const center = setup()
  const accepted = await loaded(center)
  const response = deferred<unknown>()
  center.offline.postOfflineTaskDel.mockReturnValueOnce(response.promise)
  const removing = center.remove(accepted, ['sample-hash'])
  if (change === 'close')
    center.enabled.value = false
  if (change === 'account')
    center.account.value = 'other-account'
  if (change === 'dispose')
    center.scope.stop()
  response.resolve({ state: false, message: '过期操作错误' })
  expect(await removing).toBe(false)
  expect(center.mutation.value.kind).not.toBe('error')
})

it('prevents overlapping deletes even after close and reopen', async () => {
  const center = setup()
  const accepted = await loaded(center)
  const response = deferred<unknown>()
  center.offline.postOfflineTaskDel.mockReturnValueOnce(response.promise)
  const first = center.remove(accepted, ['sample-hash'])
  await vi.waitFor(() => expect(center.offline.postOfflineTaskDel).toHaveBeenCalledOnce())
  expect(await center.remove(accepted, ['sample-hash'])).toBe(false)
  center.enabled.value = false
  center.enabled.value = true
  expect(await center.remove(accepted, ['sample-hash'])).toBe(false)
  response.resolve({ state: true })
  await first
  expect(center.offline.postOfflineTaskDel).toHaveBeenCalledOnce()
})

it('does not retry an uncertain delete until a successful refresh verifies the page', async () => {
  const center = setup()
  const accepted = await loaded(center)
  center.offline.postOfflineTaskDel.mockRejectedValueOnce(new Error('示例连接中断'))
  expect(await center.remove(accepted, ['sample-hash'])).toBe(false)
  expect(center.mutation.value).toMatchObject({ kind: 'error', uncertain: true })
  expect(await center.remove(accepted, ['sample-hash'])).toBe(false)
  expect(center.offline.postOfflineTaskDel).toHaveBeenCalledOnce()
  await center.refresh()
  expect(await center.remove(await loaded(center), ['sample-hash'])).toBe(true)
  expect(center.offline.postOfflineTaskDel).toHaveBeenCalledTimes(2)
})

it('reports an explicit deletion rejection without requiring a refresh', async () => {
  const center = setup()
  const accepted = await loaded(center)
  center.offline.postOfflineTaskDel.mockResolvedValueOnce({ state: false, message: '任务不能移除' })
  expect(await center.remove(accepted, ['sample-hash'])).toBe(false)
  expect(center.mutation.value).toMatchObject({ kind: 'error', uncertain: false, message: '任务不能移除' })
  expect(await center.remove(accepted, ['sample-hash'])).toBe(true)
})

it('marks the accepted page stale when deletion succeeds but its reload fails', async () => {
  const center = setup()
  const accepted = await loaded(center)
  center.offline.getOfflineTaskLists.mockRejectedValueOnce(new Error('示例刷新失败'))
  expect(await center.remove(accepted, ['sample-hash'])).toBe(true)
  expect(center.read.value).toMatchObject({ kind: 'error', previous: accepted, stale: true })
  expect(previous(center)?.count).toBe(7)
  expect(await center.remove(accepted, ['sample-hash'])).toBe(false)
  expect(center.offline.postOfflineTaskDel).toHaveBeenCalledOnce()
})

it('reloads the last valid page once after removing the previous last page', async () => {
  const center = setup()
  await loaded(center)
  center.offline.getOfflineTaskLists.mockResolvedValueOnce(page(3, [task('last')]))
  await center.goToPage(3)
  const accepted = await loaded(center)
  center.offline.getOfflineTaskLists.mockResolvedValueOnce(page(3, [], 2)).mockResolvedValueOnce(page(2, [task('remaining')], 2))
  expect(await center.remove(accepted, ['last'])).toBe(true)
  expect((await loaded(center)).page).toBe(2)
  expect(center.offline.getOfflineTaskLists.mock.calls.slice(-2)).toEqual([[{ page: 3, stat: 12 }], [{ page: 2, stat: 12 }]])
})

it('invalidates pending reads before deletion so old rows cannot reappear', async () => {
  const center = setup()
  const accepted = await loaded(center)
  const oldRead = deferred<unknown>()
  center.offline.getOfflineTaskLists.mockReturnValueOnce(oldRead.promise)
  const pending = center.refresh()
  expect(await center.remove(accepted, ['sample-hash'])).toBe(false)
  oldRead.resolve(page())
  await pending
  const snapshot = await loaded(center)
  center.offline.getOfflineTaskLists.mockResolvedValueOnce({ ...page(1, [], 0), count: 0 })
  expect(await center.remove(snapshot, ['sample-hash'])).toBe(true)
  expect((await loaded(center)).tasks).toEqual([])
})

it.each(['retry', 'refresh'])('recovers with %s when reloading a reduced last page first fails', async (action) => {
  const center = setup()
  await loaded(center)
  center.offline.getOfflineTaskLists.mockResolvedValueOnce(page(3, [task('last')]))
  await center.goToPage(3)
  const accepted = await loaded(center)
  center.offline.getOfflineTaskLists.mockResolvedValueOnce(page(3, [], 2)).mockRejectedValueOnce(new Error('示例回退失败'))
  await center.remove(accepted, ['last'])
  expect(center.read.value).toMatchObject({ kind: 'error', requestedPage: 2, stale: true })
  if (action === 'retry') {
    center.offline.getOfflineTaskLists.mockResolvedValueOnce(page(2, [task('remaining')], 2))
    await center.goToPage(2)
  }
  else {
    center.offline.getOfflineTaskLists.mockResolvedValueOnce(page(3, [], 2)).mockResolvedValueOnce(page(2, [task('remaining')], 2))
    await center.refresh()
  }
  expect((await loaded(center)).page).toBe(2)
})

async function failedTask(center: ReturnType<typeof setup>) {
  await loaded(center)
  center.offline.getOfflineTaskLists.mockResolvedValueOnce(page(1, [task('failed-task', -1)]))
  await center.setCategory('failed')
  return loaded(center)
}

it('restarts the existing failed task without removing it or resubmitting its source', async () => {
  const center = setup()
  const snapshot = await failedTask(center)
  center.offline.getOfflineTaskLists.mockResolvedValueOnce({ ...page(1, [], 0), count: 0 })
  expect(await center.retry(snapshot, 'failed-task')).toBe(true)
  expect(center.offline.postOfflineTaskRestart).toHaveBeenCalledExactlyOnceWith({ info_hash: 'failed-task' })
  expect(center.offline.postOfflineTaskDel).not.toHaveBeenCalled()
  expect((await loaded(center)).tasks).toEqual([])
})

it('rejects retrying active tasks, missing hashes and stale page snapshots', async () => {
  const center = setup()
  const active = await loaded(center)
  expect(await center.retry(active, 'sample-hash')).toBe(false)
  const failed = await failedTask(center)
  expect(await center.retry(failed, 'absent-task')).toBe(false)
  await center.refresh()
  expect(await center.retry(failed, 'failed-task')).toBe(false)
  expect(center.offline.postOfflineTaskRestart).not.toHaveBeenCalled()
})

it('blocks overlapping retries and category changes until the request and reload finish', async () => {
  const center = setup()
  const snapshot = await failedTask(center)
  const response = deferred<unknown>()
  center.offline.postOfflineTaskRestart.mockReturnValueOnce(response.promise)
  const first = center.retry(snapshot, 'failed-task')
  expect(await center.retry(snapshot, 'failed-task')).toBe(false)
  await center.setCategory('all')
  expect(center.category.value).toBe('failed')
  expect(center.busy.value).toBe(true)
  response.resolve({ state: true })
  await first
  expect(center.offline.postOfflineTaskRestart).toHaveBeenCalledOnce()
})

it('allows another retry after server rejection and requires a refresh after a network error', async () => {
  const center = setup()
  const snapshot = await failedTask(center)
  center.offline.postOfflineTaskRestart.mockResolvedValueOnce({ state: false, message: '示例重试被拒绝' })
  expect(await center.retry(snapshot, 'failed-task')).toBe(false)
  expect(center.mutation.value).toEqual({ kind: 'error', uncertain: false, message: '示例重试被拒绝' })
  center.offline.postOfflineTaskRestart.mockRejectedValueOnce(new Error('示例连接中断'))
  expect(await center.retry(snapshot, 'failed-task')).toBe(false)
  expect(center.mutation.value).toMatchObject({ kind: 'error', uncertain: true })
  expect(await center.retry(snapshot, 'failed-task')).toBe(false)
  expect(center.offline.postOfflineTaskRestart).toHaveBeenCalledTimes(2)
  center.offline.getOfflineTaskLists.mockResolvedValueOnce(page(1, [task('failed-task', -1)]))
  await center.refresh()
  expect(await center.retry(await loaded(center), 'failed-task')).toBe(true)
})

it('blocks retries after reopening until the pending request finishes, and ignores responses for a previous account', async () => {
  const center = setup()
  const snapshot = await failedTask(center)
  const response = deferred<unknown>()
  center.offline.postOfflineTaskRestart.mockReturnValueOnce(response.promise)
  const first = center.retry(snapshot, 'failed-task')
  center.enabled.value = false
  center.enabled.value = true
  expect(await center.retry(snapshot, 'failed-task')).toBe(false)
  center.account.value = 'other-account'
  response.resolve({ state: true })
  expect(await first).toBe(false)
  expect(center.offline.postOfflineTaskRestart).toHaveBeenCalledOnce()
})

it('marks the page stale when retry succeeds but the reload fails', async () => {
  const center = setup()
  const snapshot = await failedTask(center)
  center.offline.getOfflineTaskLists.mockRejectedValueOnce(new Error('示例刷新失败'))
  expect(await center.retry(snapshot, 'failed-task')).toBe(true)
  expect(center.read.value).toMatchObject({ kind: 'error', stale: true, previous: snapshot, message: '任务操作已提交，但列表刷新失败，请重新加载。' })
  expect(await center.retry(snapshot, 'failed-task')).toBe(false)
})

it('allows another retry after a verification error and keeps the server message', async () => {
  const center = setup()
  const snapshot = await failedTask(center)
  center.offline.postOfflineTaskRestart.mockRejectedValueOnce(new Core.Drive115Error('示例：请先通过人机验证', Core.Drive115ErrorCode.CaptchaRequired))
  expect(await center.retry(snapshot, 'failed-task')).toBe(false)
  expect(center.mutation.value).toEqual({ kind: 'error', uncertain: false, message: '示例：请先通过人机验证' })
  expect(await center.retry(snapshot, 'failed-task')).toBe(true)
})

it('loads activeCount in the background when closed and resets on account change', async () => {
  const account = ref('')
  const enabled = ref(false)
  const offline = {
    getOfflineTaskLists: vi.fn(async (): Promise<unknown> => ({ ...page(1, [task()], 1), count: 4 })),
    postOfflineTaskDel: vi.fn(async (): Promise<unknown> => ({ state: true })),
    postOfflineTaskRestart: vi.fn(async (): Promise<unknown> => ({ state: true })),
  }
  const scope = effectScope()
  scopes.push(scope)
  const center = scope.run(() => useOfflineTasks({ account, enabled, offline }))!
  await nextTick()
  expect(offline.getOfflineTaskLists).not.toHaveBeenCalled()
  expect(center.activeCount.value).toBe(0)

  account.value = 'account-a'
  await vi.waitFor(() => expect(center.activeCount.value).toBe(4))
  expect(offline.getOfflineTaskLists).toHaveBeenCalledExactlyOnceWith({ page: 1, stat: 12 })

  const stale = deferred<unknown>()
  offline.getOfflineTaskLists.mockReturnValueOnce(stale.promise)
  const pending = center.refreshActiveCount()
  account.value = ''
  expect(center.activeCount.value).toBe(0)
  stale.resolve({ ...page(1, [task()], 1), count: 9 })
  await pending
  expect(center.activeCount.value).toBe(0)
})

it('polls activeCount while closed and stops when count reaches zero or fails', async () => {
  vi.useFakeTimers()
  try {
    const account = ref('sample-account')
    const enabled = ref(false)
    const offline = {
      getOfflineTaskLists: vi.fn<() => Promise<unknown>>()
        .mockResolvedValueOnce({ ...page(1, [task()], 1), count: 2 })
        .mockResolvedValueOnce({ ...page(1, [task()], 1), count: 1 })
        .mockResolvedValueOnce({ ...page(1, [], 0), count: 0 }),
      postOfflineTaskDel: vi.fn(async (): Promise<unknown> => ({ state: true })),
      postOfflineTaskRestart: vi.fn(async (): Promise<unknown> => ({ state: true })),
    }
    const scope = effectScope()
    scopes.push(scope)
    const center = scope.run(() => useOfflineTasks({ account, enabled, offline }))!
    await vi.waitFor(() => expect(center.activeCount.value).toBe(2))

    await vi.advanceTimersByTimeAsync(15_000)
    expect(center.activeCount.value).toBe(1)

    await vi.advanceTimersByTimeAsync(15_000)
    expect(center.activeCount.value).toBe(0)

    await vi.advanceTimersByTimeAsync(30_000)
    expect(offline.getOfflineTaskLists).toHaveBeenCalledTimes(3)
  }
  finally {
    vi.useRealTimers()
  }
})

it('updates activeCount after retrying a failed task and removing from all tasks', async () => {
  const center = setup()
  const snapshot = await failedTask(center)
  center.offline.getOfflineTaskLists
    .mockResolvedValueOnce({ ...page(1, [], 0), count: 0 })
    .mockResolvedValueOnce({ ...page(1, [task('restarted')], 1), count: 8 })
  expect(await center.retry(snapshot, 'failed-task')).toBe(true)
  await vi.waitFor(() => expect(center.activeCount.value).toBe(8))

  center.offline.getOfflineTaskLists.mockResolvedValueOnce({ ...page(1, [task('active-in-all')], 1), count: 5 })
  await center.setCategory('all')
  const allPage = await loaded(center)
  center.offline.getOfflineTaskLists
    .mockResolvedValueOnce({ ...page(1, [], 0), count: 0 })
    .mockResolvedValueOnce({ ...page(1, [], 0), count: 0 })
  expect(await center.remove(allPage, ['active-in-all'])).toBe(true)
  await vi.waitFor(() => expect(center.activeCount.value).toBe(0))
})
