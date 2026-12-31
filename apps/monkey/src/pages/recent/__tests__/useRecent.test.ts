// @vitest-environment jsdom

import type { Router } from 'vue-router'
import type { DriveEntry } from '@/app/driveHistory'
import { Core } from '@115master/drive115'
import { createPinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, effectScope, nextTick, shallowRef } from 'vue'
import { createMemoryHistory, createRouter, routerKey } from 'vue-router'
import { driveRatingKey, driveRatingSubscribeKey } from '@/app/driveRatings'
import { backgroundTasks } from '@/backgroundTasks'
import { clearHistoryAccount, historyAccount, historyProgress, verifyHistoryAccount } from '@/pages/video/data/historyAccount'
import { historyPrivacy } from '@/pages/video/data/historyPrivacy'
import { openRecentVideo, takeRecentIntent } from '@/pages/video/data/recentIntent'
import { locateMovedFile } from '../folder'
import { useRecent } from '../useRecent'

const api = vi.hoisted(() => ({
  list: vi.fn(),
  privacy: vi.fn(),
  info: vi.fn(),
  history: vi.fn(),
  uid: vi.fn(),
  confirm: vi.fn(),
  alert: vi.fn(),
  openModal: vi.fn(),
  deleteFiles: vi.fn(),
  deleteHistory: vi.fn(),
  updateHistory: vi.fn(),
  starFiles: vi.fn(),
  scoreFiles: vi.fn(),
  setFileLabels: vi.fn(),
  getLabels: vi.fn(),
}))
vi.mock('@/app/modal', () => ({ useAppModal: () => ({ confirm: api.confirm, alert: api.alert, open: api.openModal }) }))
vi.mock('@/utils/drive115Instance', () => ({
  drive115: {
    user: { getUserAq: api.uid, getRecentPrivacy: api.privacy },
    file: {
      getVideoHistory: api.list,
      getFileInfo: api.info,
      getFilesHistory: api.history,
      deleteFiles: api.deleteFiles,
      deleteVideoHistory: api.deleteHistory,
      updateFilesHistory: api.updateHistory,
      starFiles: api.starFiles,
      scoreFiles: api.scoreFiles,
    },
    tag: {
      getLabels: api.getLabels,
      setFileLabels: api.setFileLabels,
    },
  },
}))
vi.mock('@/pages/video/data/recentIntent', { spy: true })

let router: Router
let scope = effectScope()
const searchQuery = { status: 'all', ascending: false, keyword: '片段', tags: [], starred: false } as const
const user = (uid?: string) => ({ state: true, data: { uid } })
const focusWindow = () => window.dispatchEvent(new Event('focus'))
const flushRequests = () => new Promise<void>(resolve => setTimeout(resolve, 0))

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(done => resolve = done)
  return { promise, resolve }
}

function holdNavigation(stage: 'beforeEach' | 'beforeResolve' = 'beforeEach') {
  const entered = deferred<void>()
  const release = deferred<void>()
  const remove = router[stage](() => {
    remove()
    entered.resolve()
    return release.promise
  })
  return { entered: entered.promise, release: release.resolve }
}

function mount(active = true) {
  const app = createApp({}).provide(routerKey, router)
  const entry: DriveEntry = { id: 1, active: shallowRef(active), route: shallowRef(router.currentRoute.value), refresh: shallowRef(0) }
  const state = app.runWithContext(() => scope.run(() => useRecent(entry))!)
  return { ...state, active: entry.active }
}
function response(ids: number[], total = ids.length) {
  const list = ids.map(id => ({
    id: String(id + 100),
    type: 3,
    aid: 1,
    share_id: '0',
    file_name: `片段${id}.mp4`,
    file_id: String(id),
    pick_code: `mock${id}`,
    current_time: 24,
    play_long: 60,
    update_time: 1700000000 - id,
  }))
  return { state: true, data: { list, total } }
}

function responseWithoutCode() {
  const page = response([1])
  Object.assign(page.data.list[0]!, { pick_code: undefined })
  return page
}

beforeEach(async () => {
  vi.resetAllMocks()
  router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { name: 'drive', path: '/drive/:area?/:cid?', component: {} },
      { name: 'video', path: '/video/:pickCode', component: {} },
    ],
  })
  await router.push('/drive/recent')
  vi.spyOn(router, 'push')
  localStorage.setItem('115Master_file_page_size', '2')
  clearHistoryAccount()
  api.uid.mockResolvedValue(user('1'))
  await verifyHistoryAccount()
  api.uid.mockClear()
  scope = effectScope()
  api.privacy.mockResolvedValue('enabled')
  api.list.mockResolvedValue(response([1, 2]))
  api.confirm.mockResolvedValue(true)
  api.deleteFiles.mockResolvedValue({ state: true })
  api.deleteHistory.mockResolvedValue({ state: true, code: 0 })
})
afterEach(() => {
  scope.stop()
  backgroundTasks.clearAll()
  vi.useRealTimers()
  localStorage.clear()
})

function webEvent(id: number) {
  return {
    id: String(100 + id),
    type: 3,
    user_id: 1,
    is_private: 0,
    source: 3,
    file_category: 1,
    file_id: String(id),
    parent_id: '42',
    pick_code: `mock${id}`,
    file_name: `样例${id}.mp4`,
    thumb: '/mock.jpg',
    labels: [String(id)],
    current_time: 24,
    update_time: 1700000000 - id,
    play_long: 60,
    played_end: false,
  }
}

function webPage(list: unknown[], total = list.length) {
  return { state: true, data: { list, total } }
}

describe('删除最近播放记录', () => {
  afterEach(() => {
    expect(api.deleteFiles).not.toHaveBeenCalled()
    expect(api.updateHistory).not.toHaveBeenCalled()
    expect(backgroundTasks.tasks.value).toHaveLength(0)
  })

  it('只确认删除这条记录，取消后保留原行，不核验、不提交', async () => {
    const state = mount()
    await flushRequests()
    const item = state.rows.value[0]!
    api.uid.mockClear()
    api.confirm.mockResolvedValueOnce(false)
    await state.removeHistory([item])
    expect(api.confirm).toHaveBeenCalledWith(expect.objectContaining({
      title: '删除播放记录',
      content: '确定删除「片段1.mp4」的播放记录吗？网盘文件会保留。',
      confirmText: '删除播放记录',
    }))
    expect(api.uid).not.toHaveBeenCalled()
    expect(api.deleteHistory).not.toHaveBeenCalled()
    expect(state.rows.value[0]).toBe(item)
    expect(state.busy.value).toBe(false)
  })

  it('按事件号锁定一批，失效记录也可删除，确认中不能再删文件或重复提交', async () => {
    const data = response([1, 2, 3])
    Object.assign(data.data.list[1]!, { id: '9007199254740993123', availability_state: 2, file_id: undefined })
    api.list.mockResolvedValueOnce(data)
    const state = mount()
    await flushRequests()
    const [a, b] = state.rows.value
    const selection = [a!, b!, a!]
    const confirm = deferred<boolean>()
    api.confirm.mockReturnValueOnce(confirm.promise)
    api.uid.mockClear()
    api.privacy.mockClear()
    const pending = state.removeHistory(selection)
    selection.length = 1
    await state.removeFiles(selection)
    await state.removeHistory(selection)
    expect(api.confirm).toHaveBeenCalledOnce()
    expect(api.confirm.mock.calls[0]![0].content).toContain('2 条播放记录')
    expect(api.deleteHistory).not.toHaveBeenCalled()
    confirm.resolve(true)
    await pending
    expect(api.uid).toHaveBeenCalledOnce()
    expect(api.privacy).toHaveBeenCalledOnce()
    expect(api.deleteHistory).toHaveBeenCalledExactlyOnceWith(['101', '9007199254740993123'], historyAccount.value!.signal)
    expect(state.rows.value.map(item => item.eventId)).toEqual(['103'])
    expect(state.total.value).toBe(1)
  })

  it('个人网盘回收站记录只保留脱敏行，仍可清理播放记录', async () => {
    api.list.mockResolvedValueOnce(webPage([{ ...webEvent(1), availability_state: 1 }]))
    const state = mount()
    await flushRequests()
    expect(state.rows.value).toMatchObject([{ eventId: '101', name: '视频文件', blocked: 'trash' }])
    await state.removeFiles(state.rows.value)
    expect(api.confirm).not.toHaveBeenCalled()
    await state.removeHistory(state.rows.value)
    expect(state.rows.value).toEqual([])
  })

  it('空选、伪造行或含无效事件号的批次不发起确认', async () => {
    api.list.mockResolvedValueOnce(webPage([webEvent(1), { ...webEvent(2), id: 'all' }]))
    const state = mount()
    await flushRequests()
    await state.removeHistory([])
    await state.removeHistory([{ ...state.rows.value[0]! }])
    await state.removeHistory(state.rows.value)
    expect(api.confirm).not.toHaveBeenCalled()
    expect(api.deleteHistory).not.toHaveBeenCalled()
  })

  it.each(['切号', '更换事件号', '隐私关闭', '离开页面', '撤销'])('确认期间%s，原事件不能提交', async (change) => {
    const state = mount()
    await flushRequests()
    const item = state.rows.value[0]!
    const confirm = deferred<boolean>()
    api.confirm.mockReturnValueOnce(confirm.promise)
    const pending = state.removeHistory([item])
    if (change === '切号')
      api.uid.mockResolvedValue(user('2'))
    if (change === '更换事件号')
      item.eventId = '999'
    if (change === '隐私关闭')
      api.privacy.mockResolvedValue('hidden')
    if (change === '离开页面')
      state.active.value = false
    if (change === '撤销')
      historyPrivacy(historyAccount.value!).revoke(item)
    confirm.resolve(true)
    await pending
    expect(api.deleteHistory).not.toHaveBeenCalled()
  })

  it.each([{ state: false }, { state: true, code: 403 }, { state: true, errno: '1' }, null])('删除失败 %o 保留原行，重试重新确认', async (result) => {
    const state = mount()
    await flushRequests()
    const item = state.rows.value[0]!
    if (result)
      api.deleteHistory.mockResolvedValueOnce(result)
    else
      api.deleteHistory.mockRejectedValueOnce(new Error('网络异常'))
    await state.removeHistory([item])
    expect(state.notice.value).toContain('删除播放记录失败')
    expect(state.rows.value[0]).toBe(item)
    expect(state.busy.value).toBe(false)
    await state.removeHistory([item])
    expect(api.confirm).toHaveBeenCalledTimes(2)
    expect(state.rows.value.map(row => row.fid)).toEqual(['2'])
  })

  it('删除后按剩余原始行补齐本页，翻页不会跳过记录或重新出现旧行', async () => {
    const first = response([1, 2, 3], 6)
    first.data.list[1]!.type = 4
    api.list.mockResolvedValueOnce(first).mockResolvedValueOnce(response([4, 5], 5)).mockResolvedValueOnce(response([6], 5))
    const state = mount()
    await flushRequests()
    await state.removeHistory([state.rows.value[0]!])
    await flushRequests()
    expect(api.list.mock.calls[1]![0]).toEqual({ offset: 2, limit: 2 })
    expect(state.groups.value[0]!.items.map(item => item.eventId)).toEqual(['103', '104'])
    state.page.value = 2
    await flushRequests()
    expect(api.list.mock.calls[2]![0]).toEqual({ offset: 4, limit: 2 })
    expect(state.groups.value[0]!.items.map(item => item.eventId)).toEqual(['105', '106'])
    expect(state.total.value).toBe(4)
  })

  it('删完整页后仍会读取下一批', async () => {
    api.list.mockResolvedValueOnce(response([1, 2], 3)).mockResolvedValueOnce(response([3]))
    const state = mount()
    await flushRequests()
    await state.removeHistory(state.rows.value)
    await flushRequests()
    expect(api.list.mock.calls[1]![0].offset).toBe(0)
    expect(state.rows.value.map(row => row.eventId)).toEqual(['103'])
    expect(state.page.value).toBe(1)
  })

  it('删除后旧刷新回包不可恢复同一事件，允许显示同文件的另一次观看', async () => {
    const state = mount()
    await flushRequests()
    const result = deferred<{ state: boolean, code: number }>()
    api.deleteHistory.mockReturnValueOnce(result.promise)
    const pending = state.removeHistory([state.rows.value[0]!])
    await flushRequests()
    const list = deferred<ReturnType<typeof response>>()
    api.list.mockReturnValueOnce(list.promise)
    const refresh = state.refresh()
    await flushRequests()
    result.resolve({ state: true, code: 0 })
    await pending
    list.resolve(response([1, 2]))
    await refresh
    expect(state.rows.value.map(row => row.eventId)).toEqual(['102'])
    api.list.mockResolvedValueOnce(webPage([{ ...webEvent(1), id: '201' }, webEvent(2)]))
    await state.refresh()
    expect(state.rows.value.map(row => row.eventId)).toEqual(['201', '102'])
  })

  it('回到列表后删除的是同文件当前事件，切号后旧回包不能删除新账号同号事件', async () => {
    const state = mount()
    await flushRequests()
    state.keyword.value = '片段1'
    await nextTick()
    state.active.value = false
    api.list.mockResolvedValue(webPage([{ ...webEvent(1), id: '201' }, webEvent(2)]))
    state.active.value = true
    await flushRequests()
    const result = deferred<{ state: boolean, code: number }>()
    api.deleteHistory.mockReturnValueOnce(result.promise)
    const signal = historyAccount.value!.signal
    expect(state.groups.value[0]?.items[0]?.eventId).toBe('201')
    const pending = state.removeHistory([state.rows.value[0]!])
    await flushRequests()
    expect(api.deleteHistory).toHaveBeenCalledExactlyOnceWith(['201'], signal)
    api.uid.mockResolvedValue(user('2'))
    await verifyHistoryAccount()
    expect(signal.aborted).toBe(true)
    const page = response([1, 2])
    page.data.list[0]!.id = '201'
    api.list.mockResolvedValue(page)
    await state.refresh()
    result.resolve({ state: true, code: 0 })
    await pending
    expect(state.rows.value.map(row => row.eventId)).toEqual(['201', '102'])
  })
})

describe('删除最近播放的网盘文件', () => {
  it('单项确认显示文件名，取消时连账号复核都不发起', async () => {
    const state = mount()
    await flushRequests()
    const item = state.rows.value[0]!
    api.uid.mockClear()
    api.confirm.mockResolvedValueOnce(false)
    await state.removeFiles([item])
    expect(api.confirm).toHaveBeenCalledWith(expect.objectContaining({
      title: '删除文件',
      content: '确定将网盘文件「片段1.mp4」移入回收站吗？',
      confirmText: '删除',
      confirmColor: 'error',
    }))
    expect(api.uid).not.toHaveBeenCalled()
    expect(api.deleteFiles).not.toHaveBeenCalled()
    expect(backgroundTasks.tasks.value).toHaveLength(0)
    expect(state.rows.value[0]).toBe(item)
    expect(state.busy.value).toBe(false)
  })

  it('跨目录按文件号去重并锁定确认时的清单，一次核验、一次提交，成功后失效', async () => {
    api.list.mockResolvedValue(webPage([webEvent(1), { ...webEvent(2), file_id: '9007199254740993', parent_id: '77' }]))
    const state = mount()
    await flushRequests()
    const [a, b] = state.rows.value
    const selected = [a!, b!, a!]
    const confirm = deferred<boolean>()
    api.confirm.mockReturnValueOnce(confirm.promise)
    api.uid.mockClear()
    api.privacy.mockClear()
    const pending = state.removeFiles(selected)
    selected.splice(0, 2)
    await state.removeFiles(selected)
    expect(api.confirm).toHaveBeenCalledOnce()
    expect(api.confirm.mock.calls[0]![0].content).toBe('确定将选中的 2 个网盘文件移入回收站吗？')
    expect(api.deleteFiles).not.toHaveBeenCalled()
    confirm.resolve(true)
    await pending
    expect(api.uid).toHaveBeenCalledOnce()
    expect(api.privacy).toHaveBeenCalledOnce()
    expect(api.deleteFiles).toHaveBeenCalledExactlyOnceWith({ 'pid': '0', 'fid[0]': '1', 'fid[1]': '9007199254740993' })
    expect(api.deleteHistory).not.toHaveBeenCalled()
    expect(api.info).not.toHaveBeenCalled()
    expect(api.history).not.toHaveBeenCalled()
    expect(api.list).toHaveBeenCalledOnce()
    expect(backgroundTasks.tasks.value[0]?.state).toMatchObject({ status: 'succeeded', summary: '已移入回收站' })
    expect(state.rows.value.map(item => item.blocked)).toEqual(['trash', 'trash'])
    await state.removeFiles([a!])
    await state.removeFiles(state.rows.value)
    await state.open(a!, 'folder')
    expect(api.confirm).toHaveBeenCalledOnce()
    expect(router.push).not.toHaveBeenCalled()
  })

  it.each([
    { file_id: undefined, parent_id: '42', pick_code: '999' },
    { file_id: '0' },
    { file_id: '12.5' },
    { file_category: 0 },
    { owner_id: '2' },
    { availability_state: 1 },
  ])('空选择、伪造行或含不可删除项 %o 时整批拒绝', async (change) => {
    const records = response([1, 2])
    Object.assign(records.data.list[1]!, change)
    api.list.mockResolvedValue(records)
    const state = mount()
    await flushRequests()
    expect(state.rows.value).toHaveLength(2)
    await state.removeFiles([])
    await state.removeFiles([{ ...state.rows.value[0]! }])
    await state.removeFiles(state.rows.value)
    expect(api.confirm).not.toHaveBeenCalled()
    expect(api.deleteFiles).not.toHaveBeenCalled()
  })

  it.each(['切号', '离开页面', '更换文件号', '刷新', '隐私关闭', '撤销', '卸载'])('确认期间%s，不删除旧目标', async (change) => {
    const state = mount()
    await flushRequests()
    const item = state.rows.value[0]!
    const confirm = deferred<boolean>()
    api.confirm.mockReturnValueOnce(confirm.promise)
    const removing = state.removeFiles([item])
    if (change === '切号')
      api.uid.mockResolvedValue(user('2'))
    if (change === '离开页面')
      state.active.value = false
    if (change === '更换文件号')
      item.fid = '999'
    if (change === '刷新')
      await state.refresh()
    if (change === '隐私关闭')
      api.privacy.mockResolvedValue('hidden')
    if (change === '撤销')
      historyPrivacy(historyAccount.value!).revoke(item)
    if (change === '卸载')
      scope.stop()
    confirm.resolve(true)
    await removing
    expect(api.deleteFiles).not.toHaveBeenCalled()
    expect(backgroundTasks.tasks.value).toHaveLength(0)
  })

  it('确认后等待隐私检查时只要一个目标失效，就不发起批量请求', async () => {
    const state = mount()
    await flushRequests()
    const permission = deferred<string>()
    api.privacy.mockReturnValueOnce(permission.promise)
    const pending = state.removeFiles(state.rows.value)
    await flushRequests()
    historyPrivacy(historyAccount.value!).revoke(state.rows.value[1]!)
    permission.resolve('enabled')
    await pending
    expect(api.deleteFiles).not.toHaveBeenCalled()
  })

  it.each(['拒绝', '网络故障'])('删除接口%s保留可选记录，重试必须再次确认核验', async (failure) => {
    const state = mount()
    await flushRequests()
    const item = state.rows.value[0]!
    if (failure === '拒绝')
      api.deleteFiles.mockResolvedValueOnce({ state: false, message: '拒绝' })
    else
      api.deleteFiles.mockRejectedValueOnce(new Error('网络故障'))
    await state.removeFiles([item])
    expect(state.rows.value[0]).toBe(item)
    expect(state.busy.value).toBe(false)
    expect(backgroundTasks.tasks.value[0]?.state).toMatchObject({ status: 'failed', message: failure })
    expect(backgroundTasks.tasks.value[0]?.state).not.toHaveProperty('retry')
    await state.removeFiles([item])
    expect(api.confirm).toHaveBeenCalledTimes(2)
    expect(state.rows.value[0]?.blocked).toBe('trash')
    expect(state.rows.value[1]?.blocked).toBeUndefined()
  })

  it('删除标记跨翻页保持，手动刷新可识别还原，不解除其他访问限制', async () => {
    api.list.mockResolvedValueOnce(response([1, 2], 4)).mockResolvedValueOnce(response([3, 4], 4)).mockResolvedValueOnce(response([1, 2, 3, 4]))
    const state = mount()
    await flushRequests()
    state.restrict(state.rows.value[1]!, 'denied')
    await state.removeFiles([state.rows.value[0]!])
    state.page.value = 2
    await flushRequests()
    expect(state.rows.value[0]?.blocked).toBe('trash')
    await state.refresh()
    expect(state.rows.value[0]?.blocked).toBeUndefined()
    expect(state.rows.value[1]?.blocked).toBe('denied')
  })

  it.each(['删除前的刷新', '切换账号'])('删除请求提交后遇到%s，旧回包只影响原账号的文件', async (change) => {
    const state = mount()
    await flushRequests()
    const result = deferred<{ state: boolean }>()
    api.deleteFiles.mockReturnValueOnce(result.promise)
    const removing = state.removeFiles([state.rows.value[0]!])
    await flushRequests()
    expect(api.deleteFiles).toHaveBeenCalledOnce()
    if (change === '切换账号') {
      api.uid.mockResolvedValue(user('2'))
      await verifyHistoryAccount()
    }
    const list = deferred<ReturnType<typeof response>>()
    api.list.mockReturnValueOnce(list.promise)
    const refreshing = state.refresh()
    await flushRequests()
    result.resolve({ state: true })
    await removing
    list.resolve(response([1, 2]))
    await refreshing
    expect(state.rows.value[0]?.fid).toBe('1')
    expect(state.rows.value[0]?.blocked).toBe(change === '切换账号' ? undefined : 'trash')
  })
})

describe('视频播放列表', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    api.list.mockResolvedValue(webPage([webEvent(1)]))
  })

  it('同账号非私密记录沿用列表数据，第四项可直接搜到，定位不逐条查文件和断点', async () => {
    localStorage.setItem('115Master_file_page_size', '30')
    api.list.mockResolvedValue(webPage([1, 2, 3, 4].map(webEvent)))
    const state = mount()
    await vi.runAllTimersAsync()
    expect(state.rows.value).toHaveLength(4)
    expect(state.total.value).toBe(4)
    state.keyword.value = '样例4'
    await vi.runAllTimersAsync()
    expect(state.total.value).toBe(1)
    const item = state.groups.value[0]!.items[0]!
    expect(item).toMatchObject({ fid: '4', seconds: 24, parentId: '42', cover: '/mock.jpg', tags: ['4'] })
    await state.open(item, 'folder')
    expect(router.currentRoute.value.fullPath).toBe('/drive/42?locate=4')
    expect(api.list).toHaveBeenCalledOnce()
    expect(api.info).not.toHaveBeenCalled()
    expect(api.history).not.toHaveBeenCalled()
  })

  it.each(['prompt', 'continue', 'replay'] as const)('已有播放码时立即导航，不再请求账号、隐私或文件：%s', async (mode) => {
    const state = mount()
    await vi.runAllTimersAsync()
    api.uid.mockClear()
    api.privacy.mockClear()
    api.info.mockRejectedValueOnce(new Error('文件属性不可用'))
    const takePreview = vi.fn()
    const opening = state.open(state.rows.value[0]!, mode, undefined, takePreview)
    expect(takePreview).toHaveBeenCalledTimes(mode === 'prompt' ? 1 : 0)
    expect(router.push).toHaveBeenCalledOnce()
    await opening
    expect(api.uid).not.toHaveBeenCalled()
    expect(api.privacy).not.toHaveBeenCalled()
    expect(api.info).not.toHaveBeenCalled()
    expect(api.history).not.toHaveBeenCalled()
    expect(api.list).toHaveBeenCalledOnce()
    expect(router.currentRoute.value.fullPath).toBe('/video/mock1')
    expect(router.options.history.state).not.toHaveProperty('previewSeconds')
    expect(takeRecentIntent(router, 'mock1')).toMatchObject({ mode, account: historyAccount.value, fid: '1', eventId: '101' })
    expect(takeRecentIntent(router, 'mock1')).toBeUndefined()
  })

  it.each(['切号', '撤销'])('%s后不能从旧快览打开播放器', async (change) => {
    const state = mount()
    await vi.runAllTimersAsync()
    const item = state.rows.value[0]!
    expect(state.videoHref(item)).toBe('/video/mock1')
    if (change === '切号') {
      api.uid.mockResolvedValue(user('2'))
      await verifyHistoryAccount()
    }
    else {
      historyPrivacy(historyAccount.value!).revoke(item)
    }
    expect(state.videoHref(item)).toBeUndefined()
    const takePreview = vi.fn()
    await state.open(item, 'prompt', undefined, takePreview)
    expect(takePreview).not.toHaveBeenCalled()
    expect(router.push).not.toHaveBeenCalled()
    expect(openRecentVideo).not.toHaveBeenCalled()
  })

  it('跨页标签匹配字符串、数字和标签对象，未加载页不计作搜索命中', async () => {
    const list = [['7'], [7], [{ id: '7' }], [{ id: 7 }], [{ id: 8 }]].map((labels, i) => ({ ...webEvent(i + 1), labels }))
    api.list.mockImplementation(async ({ offset, limit }) => webPage(list.slice(offset, offset + limit), list.length))
    const state = mount()
    await vi.runAllTimersAsync()
    state.tags.value = ['7']
    await vi.runAllTimersAsync()
    expect(state.total.value).toBe(4)
    state.page.value = 2
    expect(state.groups.value.flatMap(g => g.items.map(i => i.fid))).toEqual(['3', '4'])
    expect(api.info).not.toHaveBeenCalled()
    expect(api.history).not.toHaveBeenCalled()
  })

  it('无限滚动按原始偏移追加并保留前面的日期分组，切回标签页不重复读取', async () => {
    localStorage.setItem('115Master_drive_list_load_mode', 'infinite')
    const list = [1, 2, 3, 4, 5].map(webEvent)
    api.list.mockImplementation(async ({ offset, limit }) => webPage(list.slice(offset, offset + limit), list.length))
    const state = mount()
    await vi.runAllTimersAsync()
    const ids = () => state.groups.value.flatMap(g => g.items.map(i => i.fid))
    expect(ids()).toEqual(['1', '2'])
    expect(state.hasMore.value).toBe(true)
    state.loadMore()
    state.loadMore()
    await vi.runAllTimersAsync()
    expect(ids()).toEqual(['1', '2', '3', '4'])
    focusWindow()
    await vi.runAllTimersAsync()
    expect(ids()).toHaveLength(4)
    state.loadMore()
    await vi.runAllTimersAsync()
    expect(ids()).toHaveLength(5)
    expect(state.hasMore.value).toBe(false)
    expect(api.list.mock.calls.map(([params]) => params.offset)).toEqual([0, 2, 4])
    expect(api.info).not.toHaveBeenCalled()
    expect(api.history).not.toHaveBeenCalled()
  })

  it('滚动追加失败保留已有记录，只在重试时再次请求原始偏移', async () => {
    localStorage.setItem('115Master_drive_list_load_mode', 'infinite')
    api.list.mockResolvedValueOnce(webPage([webEvent(1), webEvent(2)], 4))
      .mockRejectedValueOnce(new Error('503'))
      .mockResolvedValueOnce(webPage([webEvent(3), webEvent(4)], 4))
    const state = mount()
    await vi.runAllTimersAsync()
    state.loadMore()
    await vi.runAllTimersAsync()
    expect(state.moreError.value).toContain('加载下一页失败')
    expect(state.rows.value).toHaveLength(2)
    state.loadMore()
    await vi.runAllTimersAsync()
    expect(api.list).toHaveBeenCalledTimes(2)
    await state.retry()
    expect(state.groups.value.flatMap(group => group.items)).toHaveLength(4)
    expect(api.list.mock.calls.map(([params]) => params.offset)).toEqual([0, 2, 2])
  })

  it('刷新收到其他账号的事件后清屏，禁止使用旧入口', async () => {
    const state = mount()
    await vi.runAllTimersAsync()
    const old = state.rows.value[0]!
    api.list.mockResolvedValue(webPage([webEvent(1), { ...webEvent(2), user_id: 2 }]))
    await state.refresh()
    expect(state.rows.value).toEqual([])
    expect(state.error.value).toContain('无权')
    await state.open(old, 'continue')
    expect(openRecentVideo).not.toHaveBeenCalled()
    expect(api.info).not.toHaveBeenCalled()
  })

  it('跳过私密、分享和歧义行，隐藏别名不触发查档', async () => {
    api.list.mockResolvedValue(webPage([
      webEvent(1),
      { ...webEvent(1), is_private: '1' },
      { ...webEvent(2), share_id: '8' },
      { ...webEvent(3), is_share: 1 },
      { ...webEvent(4), is_private: undefined },
      { ...webEvent(5), hidden: 1 },
      { ...webEvent(6), file_category: 0 },
      { ...webEvent(7), parent_id: null },
      webEvent(8),
    ]))
    const state = mount()
    await vi.runAllTimersAsync()
    expect(state.rows.value.map(row => row.fid)).toEqual(['8'])
    expect(api.info).not.toHaveBeenCalled()
  })

  it('缺少播放码时先复核账号和隐私，再按文件号补查并续播', async () => {
    api.list.mockResolvedValueOnce(responseWithoutCode())
    api.info.mockResolvedValueOnce({ state: true, data: { file_category: 1, file_id: '1', pick_code: 'mock1' } })
    const state = mount()
    await vi.runAllTimersAsync()
    api.uid.mockClear()
    api.privacy.mockClear()
    await state.open(state.rows.value[0]!, 'continue')
    expect(api.uid).toHaveBeenCalledOnce()
    expect(api.privacy).toHaveBeenCalledOnce()
    expect(api.info).toHaveBeenCalledOnce()
    expect(api.info).toHaveBeenCalledWith({ cid: '1' }, expect.any(AbortSignal))
    expect(state.rows.value[0]?.pickCode).toBe('mock1')
    expect(takeRecentIntent(router, 'mock1')).toMatchObject({ mode: 'continue', fid: '1', eventId: '101' })
  })

  it('补查播放码时文件已转为私密，不允许进入播放器或保留标题', async () => {
    api.list.mockResolvedValueOnce(responseWithoutCode())
    const state = mount()
    await vi.runAllTimersAsync()
    api.info.mockResolvedValueOnce({ state: true, code: 0, data: { file_category: 1, pick_code: 'mock1', is_private: 1 } })
    await state.open(state.rows.value[0]!, 'continue')
    expect(openRecentVideo).not.toHaveBeenCalled()
    expect(state.rows.value).toEqual([])
  })

  it('刷新出现坏行时也先应用本批已知隐藏标志，撤销传递到只剩文件号的下一批', async () => {
    api.list.mockResolvedValueOnce(response([1, 2], 4))
    const state = mount()
    await vi.runAllTimersAsync()
    api.list.mockResolvedValueOnce(webPage([null, { type: 3, pick_code: 'mock1', hidden: 1 }], 4))
    state.page.value = 2
    await vi.runAllTimersAsync()
    expect(state.rows.value.map(row => row.fid)).toEqual(['2'])
    api.list.mockResolvedValueOnce(webPage([{ ...response([1]).data.list[0], pick_code: undefined, id: 'other' }, ...response([3]).data.list], 4))
    await state.retry()
    expect(state.rows.value.map(row => row.fid)).toEqual(['2', '3'])
  })

  it.each([
    { share_id: 9 },
    { share_code: 'mock' },
    { share_uid: 8 },
    { is_shared: 1 },
    { is_from_share: true },
    { owner_id: 2 },
    { file_uid: 2 },
    { file_user_id: 2 },
    { file_area_id: 7 },
    { source: undefined },
    { is_private: 1 },
    { is_private: undefined },
    { is_hide: 1 },
    { hidden: 1 },
    { is_secret: 1 },
    { aid: 2 },
    { aid: 1 },
    { share_id: 0 },
    { user_id: undefined },
    { file_category: 0 },
  ])('播放行有冲突或缺少归属信息时只保留同页正常视频 %o', async (flags) => {
    api.list.mockResolvedValue(webPage([{ ...webEvent(1), ...flags }, webEvent(2)]))
    const state = mount()
    await vi.runAllTimersAsync()
    expect(state.rows.value.map(row => row.fid)).toEqual(['2'])
    expect(api.info).not.toHaveBeenCalled()
  })

  it.each(['hidden', 'is_private', 'is_hidden'])('刷新时 %s 立即撤销同一文件的别名，旧入口不能打开', async (flag) => {
    api.list.mockResolvedValue(webPage([webEvent(1), webEvent(2)]))
    const state = mount()
    await vi.runAllTimersAsync()
    const stale = state.rows.value[0]!
    const alias = { ...response([1]).data.list[0], file_id: undefined, id: 'alias' }
    api.list.mockResolvedValue(webPage([alias, { ...webEvent(1), [flag]: 1 }, webEvent(2)]))
    await state.refresh()
    await state.open(stale, 'continue')
    expect(state.rows.value.map(row => row.fid)).toEqual(['2'])
    expect(openRecentVideo).not.toHaveBeenCalled()
  })

  it('刷新改报分享时旧行立即失效，保留同文件的个人事件', async () => {
    const state = mount()
    await vi.runAllTimersAsync()
    const old = state.rows.value[0]!
    api.list.mockResolvedValue(webPage([{ ...webEvent(1), share_id: 42 }, { ...webEvent(1), id: 'new' }]))
    await state.refresh()
    expect(state.rows.value.map(row => row.eventId)).toEqual(['new'])
    await state.open(old, 'continue')
    expect(openRecentVideo).not.toHaveBeenCalled()
  })
})

describe('最近播放访问会话', () => {
  it.each([
    ['无 UID', undefined, 'enabled', '无法读取'],
    ['切号', '2', 'enabled', '账号已切换'],
    ['关闭', '1', 'disabled', '已关闭'],
    ['未知', '1', 'unknown', '无法确认隐私'],
  ] as const)('首次许可迟到，聚焦发现%s后不读取列表，再次许可才恢复', async (_, uid, privacy, message) => {
    const late = deferred<string>()
    api.privacy.mockReturnValueOnce(late.promise)
    const state = mount()
    await flushRequests()
    expect(api.privacy).toHaveBeenCalledOnce()
    api.uid.mockResolvedValue(user(uid))
    api.privacy.mockResolvedValue(privacy)
    void verifyHistoryAccount()
    focusWindow()
    await flushRequests()
    late.resolve('enabled')
    await flushRequests()
    expect(api.list).not.toHaveBeenCalled()
    expect(api.privacy).toHaveBeenCalledTimes(uid === '1' ? 2 : 1)
    expect(state.error.value).toContain(message)
    expect(state.rows.value).toEqual([])

    api.uid.mockResolvedValue(user(uid ?? '1'))
    api.privacy.mockResolvedValue('enabled')
    focusWindow()
    await flushRequests()
    expect(api.list).toHaveBeenCalledOnce()
    expect(state.rows.value).toHaveLength(2)
  })

  it.each(['初次加载', '翻页', '刷新', '返回'])('%s的列表未返回时一次聚焦立即遮蔽，拒绝旧结果', async (mode) => {
    const late = deferred<ReturnType<typeof response>>()
    if (mode !== '初次加载')
      api.list.mockResolvedValueOnce(response([1, 2], 4))
    api.list.mockReturnValueOnce(late.promise)
    const state = mount()
    await flushRequests()
    if (mode === '翻页')
      state.page.value = 2
    if (mode === '刷新')
      void state.refresh()
    if (mode === '返回') {
      state.active.value = false
      state.active.value = true
    }
    await flushRequests()
    const issued = mode === '初次加载' ? 1 : 2
    expect(api.list).toHaveBeenCalledTimes(issued)
    const current = deferred<string>()
    api.privacy.mockReturnValueOnce(current.promise)
    focusWindow()
    expect(state.checking.value).toBe(true)
    late.resolve(response([7, 8], 4))
    await flushRequests()
    expect(state.checking.value).toBe(true)
    expect(state.rows.value.some(row => row.fid === '7')).toBe(false)
    expect(api.list).toHaveBeenCalledTimes(issued)
    current.resolve('unknown')
    await flushRequests()
    expect(state.error.value).toContain('无法确认隐私')
    expect(state.rows.value).toEqual([])
    expect(api.list).toHaveBeenCalledTimes(issued)
  })

  it.each([
    ['已看完', ['3'], 1],
    ['最早观看', ['4', '3'], 4],
  ] as const)('%s 补扫时聚焦，复核通过后重新扫完尾页并丢弃旧批次', async (mode, firstPage, total) => {
    const late = deferred<ReturnType<typeof response>>()
    const tail = response([3, 4], 4)
    Object.assign(tail.data.list[0]!, { played_end: 1 })
    api.list.mockResolvedValueOnce(response([1, 2], 4))
      .mockReturnValueOnce(late.promise)
      .mockResolvedValueOnce(response([1, 2], 4))
      .mockResolvedValueOnce(tail)
    const state = mount()
    await flushRequests()
    if (mode === '已看完')
      state.status.value = 'finished'
    else
      state.ascending.value = true
    await flushRequests()
    expect(api.list.mock.calls[1]?.[0].offset).toBe(2)
    focusWindow()
    expect(state.checking.value).toBe(true)
    await flushRequests()
    late.resolve(response([7, 8], 4))
    await flushRequests()
    expect(state.groups.value.flatMap(group => group.items.map(item => item.fid))).toEqual(firstPage)
    expect(state.total.value).toBe(total)
    expect(state.rows.value.map(item => item.fid)).toEqual(['1', '2', '3', '4'])
  })

  it('补扫时聚焦，复核重读失败不能恢复旧列表', async () => {
    const late = deferred<ReturnType<typeof response>>()
    api.list.mockResolvedValueOnce(response([1, 2], 4))
      .mockReturnValueOnce(late.promise)
      .mockRejectedValueOnce(new Error('502'))
    const state = mount()
    await flushRequests()
    state.ascending.value = true
    await flushRequests()
    focusWindow()
    await flushRequests()
    late.resolve(response([3, 4], 4))
    await flushRequests()
    expect(state.error.value).toContain('无法读取')
    expect(state.rows.value).toEqual([])
  })

  it('连续聚焦只接纳最后一次 UID 和许可，旧的过期响应不清掉新会话', async () => {
    const staleUid = deferred<ReturnType<typeof user>>()
    const stalePrivacy = deferred<string>()
    api.uid.mockReturnValueOnce(staleUid.promise)
    api.privacy.mockReturnValueOnce(stalePrivacy.promise)
    const state = mount()
    await nextTick()
    focusWindow()
    await flushRequests()
    expect(api.privacy).toHaveBeenCalledOnce()
    focusWindow()
    await flushRequests()
    expect(state.rows.value).toHaveLength(2)
    staleUid.resolve(user('1'))
    stalePrivacy.resolve('expired')
    await flushRequests()
    expect(api.privacy).toHaveBeenCalledTimes(2)
    expect(api.list).toHaveBeenCalledOnce()
    expect(historyAccount.value?.uid).toBe('1')
    expect(state.rows.value).toHaveLength(2)
  })

  it('切回已加载的标签页不触发刷新，用户手动刷新仍更新记录', async () => {
    const state = mount()
    await flushRequests()
    const snapshot = state.rows.value
    const permission = deferred<string>()
    api.privacy.mockReturnValueOnce(permission.promise)
    focusWindow()
    await flushRequests()
    expect(state.loading.value || state.refreshing.value || state.restoring.value).toBe(false)
    expect(state.rows.value).toBe(snapshot)
    permission.resolve('enabled')
    await flushRequests()
    expect(api.list).toHaveBeenCalledOnce()
    expect(state.rows.value).toBe(snapshot)
    api.list.mockResolvedValueOnce(response([3]))
    await state.refresh()
    expect(state.rows.value.map(item => item.fid)).toEqual(['3'])
  })

  it.each([
    ['2', 'enabled', '账号已切换'],
    ['1', 'hidden', '已隐藏'],
    ['1', 'disabled', '已关闭'],
    ['1', 'unknown', '无法确认隐私'],
  ])('切回标签页发现账号或权限变化立即清空原列表：%s %s', async (uid, privacy, message) => {
    const state = mount()
    await flushRequests()
    expect(state.rows.value).toHaveLength(2)
    api.uid.mockResolvedValue(user(uid))
    api.privacy.mockResolvedValue(privacy)
    focusWindow()
    await flushRequests()
    expect(state.rows.value).toEqual([])
    expect(state.error.value).toContain(message)
    expect(api.list).toHaveBeenCalledOnce()
  })

  it('切回时收到的单文件撤销不会被迟到的账号许可覆盖', async () => {
    const state = mount()
    await flushRequests()
    const permission = deferred<string>()
    api.privacy.mockReturnValueOnce(permission.promise)
    focusWindow()
    await flushRequests()
    historyPrivacy(historyAccount.value!).revoke({ fid: '1' })
    expect(state.rows.value.map(row => row.fid)).toEqual(['2'])
    permission.resolve('enabled')
    await flushRequests()
    expect(state.rows.value.map(row => row.fid)).toEqual(['2'])
    expect(api.list).toHaveBeenCalledOnce()
  })

  it('第二页复核时再次聚焦，旧操作失效，当前核验通过后保留原页', async () => {
    api.list.mockResolvedValueOnce(response([1, 2], 4)).mockResolvedValueOnce(response([3, 4], 4))
    const state = mount()
    await flushRequests()
    state.page.value = 2
    await flushRequests()
    expect(state.page.value).toBe(2)
    const old = state.rows.value[2]!
    const info = deferred<unknown>()
    api.info.mockReturnValueOnce(info.promise)
    const opening = state.open(old, 'folder')
    await flushRequests()
    expect(api.info).toHaveBeenCalledOnce()
    const stalePermission = deferred<string>()
    api.privacy.mockReturnValueOnce(stalePermission.promise)
    focusWindow()
    await flushRequests()
    expect(api.list).toHaveBeenCalledTimes(2)
    const current = deferred<ReturnType<typeof user>>()
    api.uid.mockReturnValueOnce(current.promise)
    focusWindow()
    state.page.value = 1
    await state.open(old, 'folder')
    void state.refresh()
    stalePermission.resolve('hidden')
    await flushRequests()
    expect(state.checking.value).toBe(true)
    expect(state.page.value).toBe(2)
    expect(api.list).toHaveBeenCalledTimes(2)
    current.resolve(user('1'))
    await flushRequests()
    expect(state.busy.value).toBe(false)
    expect(state.checking.value).toBe(false)
    expect(state.page.value).toBe(2)
    expect(state.groups.value[0]?.items.map(row => row.fid)).toEqual(['3', '4'])
    info.resolve({ state: true, data: { file_category: 1, pick_code: 'mock3', parent_id: '42' } })
    await opening
    expect(openRecentVideo).not.toHaveBeenCalled()
    expect(router.push).not.toHaveBeenCalled()
  })

  it.each([
    ['continue', 'beforeEach'],
    ['folder', 'beforeEach'],
    ['continue', 'beforeResolve'],
    ['folder', 'beforeResolve'],
  ] as const)('%s 在 %s 期间聚焦发现隐私关闭，撤销已发起的导航', async (mode, stage) => {
    api.info.mockResolvedValue({ state: true, data: { file_category: 1, pick_code: 'mock1', parent_id: '42' } })
    const state = mount()
    await flushRequests()
    const held = holdNavigation(stage)
    const opening = state.open(state.rows.value[0]!, mode)
    await held.entered
    api.privacy.mockResolvedValue('disabled')
    focusWindow()
    await flushRequests()
    expect(state.error.value).toContain('已关闭')
    held.release()
    await opening
    expect(router.currentRoute.value.fullPath).toBe('/drive/recent')
    expect(takeRecentIntent(router, 'mock1')).toBeUndefined()

    api.privacy.mockResolvedValue('enabled')
    focusWindow()
    await flushRequests()
    await state.open(state.rows.value[0]!, mode)
    expect(router.currentRoute.value.fullPath).toBe(mode === 'folder' ? '/drive/42?locate=1' : '/video/mock1')
    if (mode === 'continue')
      expect(takeRecentIntent(router, 'mock1')).toMatchObject({ mode, fid: '1' })
  })

  it.each(['/drive/7', '/video/mock1'])('旧动作仍在等待时不拦截独立导航 %s', async (url) => {
    api.info.mockResolvedValue({ state: true, data: { file_category: 1, pick_code: 'mock1' } })
    const state = mount()
    await flushRequests()
    const held = holdNavigation()
    const opening = state.open(state.rows.value[0]!, 'continue')
    await held.entered
    focusWindow()
    await flushRequests()
    await router.push(url)
    held.release()
    await opening
    expect(router.currentRoute.value.fullPath).toBe(url)
    expect(takeRecentIntent(router, 'mock1')).toBeUndefined()
  })

  it('独立目录导航已替代旧动作时，聚焦只撤销旧动作', async () => {
    api.info.mockResolvedValue({ state: true, data: { file_category: 1, pick_code: 'mock1' } })
    const state = mount()
    await flushRequests()
    const held = holdNavigation()
    const other = holdNavigation('beforeResolve')
    const opening = state.open(state.rows.value[0]!, 'continue')
    await held.entered
    const navigating = router.push('/drive/7')
    await other.entered
    focusWindow()
    other.release()
    await navigating
    held.release()
    await opening
    expect(router.currentRoute.value.fullPath).toBe('/drive/7')
  })

  it.each(['聚焦', '卸载'])('导航刚入队即%s，未开始解析的动作也失效', async (event) => {
    api.info.mockResolvedValue({ state: true, data: { file_category: 1, pick_code: 'mock1' } })
    const state = mount()
    await flushRequests()
    router.currentRoute.value.matched[0]!.leaveGuards.add(() => {
      if (event === '聚焦')
        focusWindow()
      else
        scope.stop()
    })
    await state.open(state.rows.value[0]!, 'continue')
    expect(router.push).toHaveBeenCalledOnce()
    expect(router.currentRoute.value.fullPath).toBe('/drive/recent')
    expect(takeRecentIntent(router, 'mock1')).toBeUndefined()
  })

  it('uID 核验返回 429 后按 Retry-After 退避，不广播退出或立即重试', async () => {
    api.uid.mockRejectedValueOnce(new Core.Drive115Error('限流', Core.Drive115ErrorCode.RateLimited, { retryAfterMs: 30_000 }))
    const state = mount()
    await vi.waitFor(() => expect(state.error.value).toContain('频繁'))
    expect(state.retryable.value).toBe(false)
    focusWindow()
    focusWindow()
    await state.retry()
    expect(api.uid).toHaveBeenCalledTimes(1)
    expect(api.list).not.toHaveBeenCalled()
    expect(historyAccount.value?.uid).toBe('1')
  })

  it('文件打开时隐私核验被限流，继续聚焦和切换账号都不能跳过退避', async () => {
    const state = mount()
    await flushRequests()
    vi.useFakeTimers()
    api.privacy.mockRejectedValueOnce(new Core.Drive115Error('限流', Core.Drive115ErrorCode.RateLimited, { retryAfterMs: 3000 }))
    await state.open(state.rows.value[0]!, 'folder')
    expect(state.error.value).toContain('频繁')
    expect(state.rows.value).toEqual([])
    focusWindow()
    api.uid.mockResolvedValue(user('2'))
    await verifyHistoryAccount()
    await vi.advanceTimersByTimeAsync(2999)
    focusWindow()
    await vi.advanceTimersByTimeAsync(1)
    expect(api.privacy).toHaveBeenCalledTimes(2)
    expect(api.list).toHaveBeenCalledOnce()
    focusWindow()
    await vi.advanceTimersByTimeAsync(0)
    expect(api.list).toHaveBeenCalledTimes(2)
    expect(state.rows.value).toHaveLength(2)
  })

  it.each(['hidden', 'disabled', 'unknown', 'expired'])('非活动页面和隐私状态 %s 均不读历史', async (privacy) => {
    api.privacy.mockResolvedValue(privacy)
    const state = mount(false)
    expect(api.privacy).not.toHaveBeenCalled()
    state.active.value = true
    await vi.waitFor(() => expect(state.error.value).toBeTruthy())
    expect(api.list).not.toHaveBeenCalled()
    expect(state.total.value).toBe(0)
  })

  it('翻页失败保留当前位置，重试按原始偏移去重，搜索和排序覆盖后续页', async () => {
    api.list.mockResolvedValueOnce(response([1, 2], 5))
      .mockRejectedValueOnce(new Core.Drive115Error('请求失败', Core.Drive115ErrorCode.NetworkError))
      .mockResolvedValueOnce(response([2, 3], 5))
      .mockResolvedValueOnce(response([4], 5))
    const state = mount()
    await vi.waitFor(() => expect(state.total.value).toBe(5))
    expect(api.info).not.toHaveBeenCalled()
    expect(openRecentVideo).not.toHaveBeenCalled()
    state.page.value = 2
    await vi.waitFor(() => expect(state.moreError.value).toBeTruthy())
    expect(state.page.value).toBe(1)
    expect(state.groups.value[0]?.items[0]?.fid).toBe('1')
    await state.retry()
    expect(api.list.mock.calls.map(([params]) => params.offset)).toEqual([0, 2, 2, 4])
    expect(state.page.value).toBe(2)
    expect(state.total.value).toBe(4)
    expect(state.groups.value[0]?.continued).toBe(true)
    state.ascending.value = true
    await nextTick()
    expect(state.groups.value[0]?.items[0]?.fid).toBe('4')
    state.keyword.value = '片段3'
    expect(state.total.value).toBe(1)
    state.clearFilters()
    expect(state.total.value).toBe(4)
  })

  it('翻页限流期间不能新建搜索列表，退避结束后恢复搜索', async () => {
    api.list.mockResolvedValueOnce(response([1, 2], 4))
      .mockRejectedValueOnce(new Core.Drive115Error('限流', Core.Drive115ErrorCode.RateLimited, { retryAfterMs: 3000 }))
    const state = mount()
    await flushRequests()
    vi.useFakeTimers()
    state.page.value = 2
    await vi.advanceTimersByTimeAsync(2999)
    expect(state.moreError.value).toContain('频繁')
    expect(await state.search(searchQuery)).toBe(false)
    expect(router.currentRoute.value.fullPath).toBe('/drive/recent')
    expect(api.list).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(1)
    expect(await state.search(searchQuery)).toBe(true)
    expect(router.currentRoute.value.fullPath).toBe('/drive/recent?search=1')
  })

  it('搜索路由等待期间收到翻页限流，不能进入新列表', async () => {
    api.list.mockResolvedValueOnce(response([1, 2], 4))
      .mockRejectedValueOnce(new Core.Drive115Error('限流', Core.Drive115ErrorCode.RateLimited))
    const state = mount()
    await flushRequests()
    const held = holdNavigation()
    const searching = state.search(searchQuery)
    await held.entered
    state.page.value = 2
    await flushRequests()
    expect(state.moreError.value).toContain('频繁')
    held.release()
    expect(await searching).toBe(false)
    expect(router.currentRoute.value.fullPath).toBe('/drive/recent')
  })

  it.each(['入队', 'beforeEach', 'beforeResolve'] as const)('搜索在 %s 时卸载，撤销已发起的导航', async (stage) => {
    const state = mount()
    await flushRequests()
    const held = stage === '入队' ? undefined : holdNavigation(stage)
    const searching = state.search(searchQuery)
    expect(router.push).toHaveBeenCalledOnce()
    if (held)
      await held.entered
    scope.stop()
    held?.release()
    expect(await searching).toBe(false)
    expect(router.currentRoute.value.fullPath).toBe('/drive/recent')
  })

  it.each([
    ['入队', '账号已切换', '2', 'enabled'],
    ['beforeEach', '账号已切换', '2', 'enabled'],
    ['beforeResolve', '账号已切换', '2', 'enabled'],
    ['beforeEach', '已关闭', '1', 'disabled'],
    ['beforeResolve', '无法确认隐私', '1', 'unknown'],
    ['beforeResolve', '无法读取', undefined, 'enabled'],
  ] as const)('搜索在 %s 时聚焦并提示“%s”，清屏后不再加载新列表', async (stage, message, uid, privacy) => {
    const state = mount()
    await flushRequests()
    router.afterEach((to, _, failure) => {
      if (!failure && to.query.search === '1')
        mount()
    })
    const held = stage === '入队' ? undefined : holdNavigation(stage)
    const searching = state.search(searchQuery)
    if (held)
      await held.entered
    api.uid.mockResolvedValue(user(uid))
    api.privacy.mockResolvedValue(privacy)
    focusWindow()
    await flushRequests()
    expect(state.error.value).toContain(message)
    expect(state.rows.value).toEqual([])
    held?.release()
    const result = await searching
    await flushRequests()
    expect(api.list).toHaveBeenCalledOnce()
    expect(result).toBe(false)
    expect(router.currentRoute.value.fullPath).toBe('/drive/recent')
  })

  it.each(['失活', '隐私关闭'])('搜索等待期间%s，恢复后旧搜索仍然失效', async (reason) => {
    const state = mount()
    await flushRequests()
    const held = holdNavigation('beforeResolve')
    const searching = state.search(searchQuery)
    await held.entered
    if (reason === '失活') {
      state.active.value = false
      state.active.value = true
    }
    else {
      api.privacy.mockResolvedValueOnce('disabled')
      focusWindow()
      await flushRequests()
      expect(state.error.value).toContain('已关闭')
      await state.retry()
    }
    await flushRequests()
    expect(state.rows.value).toHaveLength(2)
    held.release()
    expect(await searching).toBe(false)
    expect(router.currentRoute.value.fullPath).toBe('/drive/recent')
  })

  it.each(['enabled', 'disabled', '卸载'])('搜索入队即聚焦，同号复核结束前不跳页，结果为 %s', async (privacy) => {
    const state = mount()
    await flushRequests()
    const permission = deferred<string>()
    api.privacy.mockReturnValueOnce(permission.promise)
    const searching = state.search(searchQuery)
    focusWindow()
    await flushRequests()
    expect(state.checking.value).toBe(true)
    expect(router.currentRoute.value.fullPath).toBe('/drive/recent')
    expect(api.list).toHaveBeenCalledOnce()

    if (privacy === '卸载') {
      scope.stop()
      expect(await searching).toBe(false)
      permission.resolve('enabled')
      await flushRequests()
      expect(router.currentRoute.value.fullPath).toBe('/drive/recent')
      expect(api.list).toHaveBeenCalledOnce()
      return
    }
    permission.resolve(privacy)
    const allowed = privacy === 'enabled'
    expect(await searching).toBe(allowed)
    expect(router.currentRoute.value.fullPath).toBe(allowed ? '/drive/recent?search=1' : '/drive/recent')
    expect(router.currentRoute.value.query).toEqual(allowed ? { search: '1' } : {})
    expect(mount(false).keyword.value).toBe(allowed ? '片段' : '')
    expect(api.uid).toHaveBeenCalledTimes(2)
    expect(api.privacy).toHaveBeenCalledTimes(2)
  })

  it.each(['beforeEach', 'beforeResolve'] as const)('旧搜索停在前置 %s 时，独立同址导航不继承旧条件', async (stage) => {
    const held = holdNavigation(stage)
    const state = mount()
    await flushRequests()
    const searching = state.search(searchQuery)
    await held.entered
    await router.push('/drive/recent?search=1')
    held.release()
    expect(await searching).toBe(false)
    expect(router.currentRoute.value.fullPath).toBe('/drive/recent?search=1')
    expect(mount(false).searchVisit).toBe(false)
  })

  it.each(['新搜索', '全部文件', '同址导航'])('前置守卫里已切号的旧搜索不阻止后发的%s', async (action) => {
    const held = holdNavigation('beforeEach')
    const state = mount()
    await flushRequests()
    const searching = state.search(searchQuery)
    await held.entered
    api.uid.mockResolvedValue(user('2'))
    focusWindow()
    await flushRequests()
    expect(state.error.value).toContain('账号已切换')
    if (action === '新搜索') {
      await state.retry()
      expect(await state.search({ ...searchQuery, keyword: '片段2' })).toBe(true)
    }
    else {
      await router.push(action === '全部文件' ? '/drive' : '/drive/recent?search=1')
    }
    held.release()
    expect(await searching).toBe(false)
    expect(router.currentRoute.value.fullPath).toBe(action === '全部文件' ? '/drive' : '/drive/recent?search=1')
    if (action !== '全部文件')
      expect(mount(false).keyword.value).toBe(action === '新搜索' ? '片段2' : '')
  })

  it('翻页限流后重新激活时不展示未经复核的旧账号内容', async () => {
    api.list.mockResolvedValueOnce(response([1, 2], 4))
      .mockRejectedValueOnce(new Core.Drive115Error('限流', Core.Drive115ErrorCode.RateLimited, { retryAfterMs: 3000 }))
    const state = mount()
    await vi.waitFor(() => expect(state.total.value).toBe(4))
    state.page.value = 2
    await vi.waitFor(() => expect(state.moreError.value).toContain('频繁'))
    expect(state.rows.value).toHaveLength(2)
    state.active.value = false
    state.active.value = true
    expect(state.rows.value).toHaveLength(0)
    expect(state.error.value).toContain('频繁')
    expect(api.list).toHaveBeenCalledTimes(2)
  })

  it('换号清屏，旧列表迟到不能覆盖新账号', async () => {
    let resolve!: (page: ReturnType<typeof response>) => void
    const late = new Promise<ReturnType<typeof response>>((done) => {
      resolve = done
    })
    api.list.mockReturnValueOnce(late)
    const state = mount()
    await vi.waitFor(() => expect(api.list).toHaveBeenCalled())
    api.uid.mockResolvedValue(user('2'))
    await verifyHistoryAccount()
    expect(state.rows.value).toHaveLength(0)
    await state.refresh()
    resolve(response([7, 8]))
    await late
    await nextTick()
    expect(state.rows.value.map(row => row.fid)).toEqual(['1', '2'])
  })

  it('回到原位后显示倒退的进度，随后隐私关闭清屏', async () => {
    const state = mount()
    await vi.waitFor(() => expect(state.total.value).toBe(2))
    state.active.value = false
    historyProgress.value = { uid: '1', pickCode: 'mock2', done: false, seconds: 5, watchedAt: 1700000100 }
    state.active.value = true
    await vi.waitFor(() => expect(state.rows.value[1]?.seconds).toBe(5))
    api.privacy.mockResolvedValue('disabled')
    await state.refresh()
    expect(state.rows.value).toHaveLength(0)
    expect(state.error.value).toContain('关闭')
  })

  it.each([0, '0', 42, '9007199254740993123'])('从列表直接定位到父目录 %s，不请求文件属性', async (parent) => {
    const page = response([1])
    Object.assign(page.data.list[0]!, { parent_id: parent })
    api.list.mockResolvedValueOnce(page)
    const state = mount()
    await flushRequests()
    await state.open(state.rows.value[0]!, 'folder')
    expect(api.info).not.toHaveBeenCalled()
    expect(router.currentRoute.value.fullPath).toBe(`/drive/${parent}?locate=1`)
  })

  it('无效目录仅按需补查一次，不把脏值传入路由', async () => {
    const page = response([1])
    Object.assign(page.data.list[0]!, { parent_id: '42?locate=7' })
    api.list.mockResolvedValueOnce(page)
    api.info.mockResolvedValueOnce({ state: true, data: { file_category: 1, parent_id: '6' } })
    const state = mount()
    await flushRequests()
    await state.open(state.rows.value[0]!, 'folder')
    expect(api.info).toHaveBeenCalledTimes(1)
    expect(router.currentRoute.value.fullPath).toBe('/drive/6?locate=1')
  })

  it.each(['移动', '同目录', '私密', '切号', '离开', '分享', '取消'])('原目录找不到文件时只补查一次：%s', async (outcome) => {
    const page = response([1])
    Object.assign(page.data.list[0]!, { parent_id: '42' })
    api.list.mockResolvedValueOnce(page)
    const state = mount()
    await flushRequests()
    await state.open(state.rows.value[0]!, 'folder')
    const lookup = deferred<unknown>()
    api.info.mockReturnValueOnce(lookup.promise)
    const request = new AbortController()
    const moving = locateMovedFile(router, request.signal)
    if (outcome === '切号')
      clearHistoryAccount()
    if (outcome === '离开')
      await router.push('/drive/9')
    if (outcome === '取消')
      request.abort()
    lookup.resolve({ state: true, data: {
      file_category: 1,
      file_id: '1',
      pick_code: 'mock1',
      parent_id: outcome === '同目录' ? '42' : '0',
      is_private: outcome === '私密' ? 1 : 0,
      share_id: outcome === '分享' ? 1 : 0,
    } })
    if (request.signal.aborted || !historyAccount.value)
      await expect(moving).rejects.toMatchObject({ name: 'AbortError' })
    else
      expect(await moving).toBe(outcome === '移动')
    expect(router.currentRoute.value.fullPath).toBe(outcome === '离开' ? '/drive/9' : outcome === '移动' ? '/drive/0?locate=1' : '/drive/42?locate=1')
    expect(await locateMovedFile(router, request.signal)).toBe(false)
    expect(api.info).toHaveBeenCalledTimes(1)
  })

  it('按当前文件信息定位，拒绝关联到不一致的提取码', async () => {
    api.info.mockResolvedValueOnce({ state: true, data: { file_category: 1, file_name: '改名.mp4', pick_code: 'mock1', paths: [{ file_id: '42' }] } })
      .mockResolvedValueOnce({ state: true, data: { file_category: 1, pick_code: 'other' } })
    const state = mount()
    await vi.waitFor(() => expect(state.total.value).toBe(2))
    await state.open(state.rows.value[0]!, 'folder')
    expect(router.push).toHaveBeenCalledWith({ path: '/drive/42', query: { locate: '1' } })
    expect(state.rows.value[0]?.name).toBe('改名.mp4')
    await state.open(state.rows.value[1]!, 'folder')
    expect(state.rows.value[1]?.blocked).toBe('unlinked')
    await state.open(state.rows.value[1]!, 'continue')
    expect(router.push).toHaveBeenCalledOnce()
    expect(openRecentVideo).not.toHaveBeenCalled()
  })

  it('返回时剔除隐藏和已消失的行，不能沿用旧标题或封面', async () => {
    const state = mount()
    await vi.waitFor(() => expect(state.total.value).toBe(2))
    state.active.value = false
    const reduced = response([1, 3])
    Object.assign(reduced.data.list[0]!, { hidden: 1 })
    api.list.mockResolvedValueOnce(reduced)
    state.active.value = true
    await vi.waitFor(() => expect(state.checking.value).toBe(false))
    expect(state.rows.value.map(row => row.fid)).toEqual(['3'])
  })

  it('刷新已确认隐私关闭时丢弃迟到的文件查询', async () => {
    api.list.mockResolvedValueOnce(responseWithoutCode())
    let resolve!: (value: unknown) => void
    api.info.mockReturnValueOnce(new Promise((done) => {
      resolve = done
    }))
    const state = mount()
    await vi.waitFor(() => expect(state.total.value).toBe(1))
    const opening = state.open(state.rows.value[0]!, 'continue')
    await vi.waitFor(() => expect(api.info).toHaveBeenCalled())
    api.privacy.mockResolvedValue('disabled')
    await state.refresh()
    resolve({ state: true, data: { file_category: 1, pick_code: 'mock1' } })
    await opening
    expect(openRecentVideo).not.toHaveBeenCalled()
    expect(state.rows.value).toEqual([])
  })

  it('第二页刷新暂时失败保留快照，重试完整读取原页', async () => {
    api.list.mockResolvedValueOnce(response([1, 2], 4)).mockResolvedValueOnce(response([3, 4], 4)).mockRejectedValueOnce(new Error('502')).mockResolvedValueOnce(response([2, 1], 4)).mockResolvedValueOnce(response([3, 5], 4))
    const state = mount()
    await vi.waitFor(() => expect(state.total.value).toBe(4))
    state.page.value = 2
    await vi.waitFor(() => expect(state.page.value).toBe(2))
    await state.refresh()
    expect(state.moreError.value).toContain('刷新失败')
    expect(state.page.value).toBe(2)
    await state.retry()
    expect(state.page.value).toBe(2)
    expect(state.rows.value.map(row => row.fid)).toEqual(['1', '2', '3', '5'])
  })

  it('跨页仍保留去重时被合并掉的文件别名', async () => {
    const first = response([1, 2, 3], 5)
    Object.assign(first.data.list[0]!, { pick_code: undefined })
    Object.assign(first.data.list[1]!, { file_id: '1' })
    const second = response([4, 5], 5)
    Object.assign(second.data.list[0]!, { file_id: undefined, pick_code: 'mock2' })
    api.list.mockResolvedValueOnce(first).mockResolvedValueOnce(second)
    const state = mount()
    await vi.waitFor(() => expect(state.rows.value).toHaveLength(2))
    state.page.value = 2
    await vi.waitFor(() => expect(state.page.value).toBe(2))
    expect(state.rows.value.map(row => row.fid)).toEqual(['1', '3', '5'])
  })

  it.each(['翻页', '刷新后续页失败'])('%s 时不再显示已被标记隐藏的旧记录', async (mode) => {
    api.list.mockResolvedValueOnce(response([1, 2], 5))
    const state = mount()
    await vi.waitFor(() => expect(state.total.value).toBe(5))
    const next = response([2, 3], 5)
    Object.assign(next.data.list[0]!, { hidden: 1 })
    if (mode === '翻页') {
      api.list.mockResolvedValueOnce(next).mockResolvedValueOnce(response([4], 5))
      state.page.value = 2
      await vi.waitFor(() => expect(state.refreshing.value).toBe(false))
    }
    else {
      api.list.mockResolvedValueOnce(response([3, 4], 5))
      state.page.value = 2
      await vi.waitFor(() => expect(state.page.value).toBe(2))
      api.list.mockResolvedValueOnce(next).mockRejectedValueOnce(new Error('502'))
      await state.refresh()
    }
    expect(state.rows.value.some(row => row.fid === '2')).toBe(false)
  })

  it('当前文件属性已失权，翻页重算时不会复活原始名称或操作', async () => {
    api.list.mockResolvedValueOnce(response([1, 2], 4)).mockResolvedValueOnce(response([3, 4], 4))
    api.info.mockResolvedValueOnce({ state: true, data: { availability_state: 3 } })
    const state = mount()
    await vi.waitFor(() => expect(state.total.value).toBe(4))
    await state.open(state.rows.value[0]!, 'folder')
    state.page.value = 2
    await vi.waitFor(() => expect(state.page.value).toBe(2))
    expect(state.rows.value[0]).toMatchObject({ name: '视频文件', blocked: 'denied' })
  })

  it('续播后补齐文件 ID 仍按唯一提取码保留原目标', async () => {
    const first = response([1, 2])
    Object.assign(first.data.list[0]!, { file_id: undefined })
    api.list.mockResolvedValueOnce(first)
    const state = mount()
    await vi.waitFor(() => expect(state.total.value).toBe(2))
    state.active.value = false
    state.active.value = true
    await vi.waitFor(() => expect(state.checking.value).toBe(false))
    expect(state.rows.value[0]).toMatchObject({ eventId: '101', fid: '1' })
  })

  it('看完筛选内重播后暂留目标，刷新后才重算筛选成员', async () => {
    const finished = response([1])
    Object.assign(finished.data.list[0]!, { played_end: 1 })
    api.list.mockResolvedValueOnce(finished)
    const state = mount()
    await vi.waitFor(() => expect(state.total.value).toBe(1))
    state.status.value = 'finished'
    await nextTick()
    state.active.value = false
    state.active.value = true
    await vi.waitFor(() => expect(state.checking.value).toBe(false))
    expect(state.groups.value[0]?.items[0]?.fid).toBe('1')
    expect(state.groups.value[0]?.items[0]?.done).toBeFalsy()
    await state.refresh()
    expect(state.groups.value).toHaveLength(0)
  })

  it('单选与批量收藏、评分、打标签后立即同步列表状态与跨页评分广播', async () => {
    const page = response([1, 2])
    Object.assign(page.data.list[0]!, { star: 0, score: 2, labels: ['1'] })
    Object.assign(page.data.list[1]!, { star: 0, score: 2, labels: ['1', '2'] })
    api.list.mockResolvedValueOnce(page)
    api.starFiles.mockResolvedValue({ state: true })
    api.scoreFiles.mockResolvedValue({ state: true })
    api.setFileLabels.mockResolvedValue({ state: true })
    api.getLabels.mockResolvedValue({ state: true, data: { list: [] } })

    const listeners = new Set<(rating: { ids: readonly string[], score: 0 | 1 | 2 | 3 | 4 | 5 }) => void>()
    const publishRating = vi.fn(async (rating: { ids: readonly string[], score: 0 | 1 | 2 | 3 | 4 | 5 }) => {
      listeners.forEach(listener => listener(rating))
    })
    const pinia = createPinia()
    const app = createApp({})
      .use(pinia)
      .provide(routerKey, router)
      .provide(driveRatingKey, publishRating)
      .provide(driveRatingSubscribeKey, (listener) => {
        listeners.add(listener)
        return () => listeners.delete(listener)
      })
    const entry: DriveEntry = { id: 1, active: shallowRef(true), route: shallowRef(router.currentRoute.value), refresh: shallowRef(0) }
    const state = app.runWithContext(() => scope.run(() => useRecent(entry))!)
    await vi.waitFor(() => expect(state.total.value).toBe(2))

    // 批量收藏 → 再批量取消收藏
    await state.starFiles(state.rows.value)
    expect(api.starFiles).toHaveBeenCalledWith({ file_id: ['1', '2'], star: '1' })
    expect(state.rows.value.every(row => row.starred === true)).toBe(true)

    await state.starFiles(state.rows.value)
    expect(api.starFiles).toHaveBeenLastCalledWith({ file_id: ['1', '2'], star: '0' })
    expect(state.rows.value.every(row => row.starred === false)).toBe(true)

    // 外部评分广播同步到最近播放
    await publishRating({ ids: ['1'], score: 5 })
    expect(state.rows.value[0]?.score).toBe(5)
    expect(state.rows.value[1]?.score).toBe(2)

    let capturedOnConfirm: (() => Promise<false | void>) | undefined
    let capturedContent: (() => unknown) | undefined
    api.openModal.mockImplementation((opts: { onConfirm?: () => Promise<false | void>, content?: () => unknown }) => {
      capturedOnConfirm = opts.onConfirm
      capturedContent = opts.content
      return { closed: Promise.resolve() }
    })
    await state.tagFiles(state.rows.value)
    const vnode = capturedContent?.() as { props?: { onUpdateValue?: (ids: string[]) => void } }
    vnode?.props?.onUpdateValue?.(['1', '3'])
    await capturedOnConfirm?.()
    expect(api.setFileLabels).toHaveBeenCalledWith('1', ['1', '3'])
    expect(api.setFileLabels).toHaveBeenCalledWith('2', ['1', '2', '3'])
    expect(state.rows.value[0]?.tags).toEqual(['1', '3'])
    expect(state.rows.value[1]?.tags).toEqual(['1', '2', '3'])
  })
})
