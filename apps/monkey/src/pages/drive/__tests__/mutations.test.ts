import type { Api, Share } from '@115master/drive115'
import type { Pinia } from 'pinia'
import { createPinia, disposePinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import { router } from '@/app/router'
import { useDeleteAction } from '@/hooks/useDriveAction/useDeleteAction'
import { useFileAction } from '@/hooks/useDriveAction/useFileAction'
import { useMoveAction } from '@/hooks/useDriveAction/useMoveAction'
import { useShortcutAction } from '@/hooks/useDriveAction/useShortcutAction'
import { useTagAction } from '@/hooks/useDriveAction/useTagAction'
import { useDriveStore } from '@/store/driveList'
import { useShortcutStore } from '@/store/shortcutList'
import { useTagStore } from '@/store/tagList'
import { drive115 } from '@/utils/drive115Instance'
import { useDrivePageActions } from '../useDrivePageActions'

const modal = vi.hoisted(() => ({
  alert: vi.fn(),
  confirm: vi.fn(),
  prompt: vi.fn(),
  open: vi.fn(),
  pick: vi.fn(),
  error: vi.fn(),
}))
vi.mock('@/app/modal', () => ({ useAppModal: () => modal }))
vi.mock('@/components', () => ({
  useFileBrowserDialog: () => ({ pick: modal.pick }),
  useToast: () => ({ error: modal.error }),
}))
vi.mock('@/components/Toast', () => ({ useToast: () => ({ error: modal.error }) }))

const storage = vi.hoisted(() => ({
  mode: 'pagination',
  size: 256,
}))

vi.mock('@/utils/drive115Instance', () => ({
  drive115: {
    tag: { setFileLabels: vi.fn() },
    file: {
      getFilesWithFallback: vi.fn(),
      searchFiles: vi.fn(),
      setFilesOrder: vi.fn(),
      topFiles: vi.fn(),
      starFiles: vi.fn(),
      batchRenameFiles: vi.fn(),
      deleteFiles: vi.fn(),
      moveFiles: vi.fn(),
      getFilesMoveProgress: vi.fn(),
      setShortcuts: vi.fn(),
      getShortcuts: vi.fn(),
    },
  },
}))

vi.mock('@/app/router', () => ({
  router: {
    currentRoute: { value: { name: 'drive', params: {}, query: {} } },
    push: vi.fn(),
    afterEach: vi.fn(() => () => {}),
    beforeEach: vi.fn(() => () => {}),
  },
}))

vi.mock('@vueuse/router', () => ({
  useRouteQuery: (_key: string, defaultValue: unknown) => ref(defaultValue),
}))
vi.mock('@vueuse/core', () => ({
  useStorage: (key: string, defaultValue: unknown) => ref(
    key === '115Master_drive_list_load_mode'
      ? storage.mode
      : key === '115Master_pageSize' ? storage.size : defaultValue,
  ),
}))

const navArea = ref('all')
const navCid = ref('0')
vi.mock('@/hooks/useDriveNav', () => ({
  usePathNav: () => ({
    cid: navCid,
    area: navArea,
  }),
}))

const file = drive115.file
let pinia: Pinia

function item(fid: string, extra: Partial<Share.Entity.FilesItem> = {}): Share.Entity.FilesItem {
  return { fid, cid: '', n: `file-${fid}`, fc: 1, pc: fid, ...extra } as Share.Entity.FilesItem
}

function filesRes(
  items: Share.Entity.FilesItem[],
  total = items.length,
  extra: Partial<Api.FileApi.Res.Files> = {},
) {
  return {
    state: true,
    count: total,
    file_count: items.length,
    folder_count: 0,
    is_asc: 0,
    order: 'user_ptime',
    fc_mix: 0,
    offset: 0,
    cur: 1,
    data: items,
    path: [{ cid: 'parent' }, { cid: '0' }],
    ...extra,
  } as Awaited<ReturnType<typeof file.getFilesWithFallback>>
}

beforeEach(() => {
  pinia = createPinia()
  setActivePinia(pinia)
  navArea.value = 'all'
  navCid.value = '0'
  storage.mode = 'pagination'
  storage.size = 256
  router.currentRoute.value = { name: 'drive', params: {}, query: {} } as never
  vi.clearAllMocks()
})

afterEach(() => {
  disposePinia(pinia)
  vi.clearAllMocks()
})

async function setup() {
  vi.mocked(file.getFilesWithFallback).mockResolvedValue(filesRes([
    item('a', { n: 'a.mp4', m: 0, is_top: 0, t: 20 }),
    item('b', { t: 10 }),
  ]))
  vi.mocked(file.topFiles).mockResolvedValue({ state: true } as never)
  vi.mocked(file.starFiles).mockResolvedValue({ state: true } as never)
  vi.mocked(file.batchRenameFiles).mockResolvedValue({ state: true } as never)
  vi.mocked(file.deleteFiles).mockResolvedValue({ state: true } as never)
  vi.mocked(file.moveFiles).mockResolvedValue({ state: true } as never)
  vi.mocked(file.getFilesMoveProgress).mockResolvedValue({ progress: 100 } as never)
  vi.mocked(file.setShortcuts).mockResolvedValue({ state: true } as never)
  vi.mocked(file.getShortcuts).mockResolvedValue({ state: true, data: { list: [] } } as never)
  vi.mocked(drive115.tag.setFileLabels).mockResolvedValue({ state: true } as never)
  modal.confirm.mockResolvedValue(true)
  modal.prompt.mockResolvedValue('renamed')
  modal.pick.mockResolvedValue({ cid: '10' })
  const store = useDriveStore()
  await vi.waitFor(() => expect(store.items).toHaveLength(2))
  store.selection.radio(store.items[0]!)
  const actions = useDrivePageActions(store, {
    ...useFileAction(),
    ...useDeleteAction(),
    ...useMoveAction(),
    ...useShortcutAction(),
    ...useTagAction(),
  } as unknown as Parameters<typeof useDrivePageActions>[1], useShortcutStore())
  return { store, actions, select: (id: string) => actions.groups.flat().find(action => action.id === id)!.onSelect() }
}

describe('文件列表操作的局部更新', () => {
  it.each(['top', 'star', 'rename'])('%s 成功后仅更新目标条目', async (id) => {
    const { store, select } = await setup()
    const untouched = store.items[1]
    await select(id)
    expect(store.items[0]).toMatchObject(id === 'top' ? { is_top: 1 } : id === 'star' ? { m: 1 } : { n: 'renamed.mp4' })
    expect(store.items[1]).toBe(untouched)
    expect(file.getFilesWithFallback).toHaveBeenCalledTimes(1)
    expect(store.selection.count).toBe(0)
  })

  it.each(['delete', 'move', 'improve', 'drag'])('%s 成功后仅移除目标条目', async (id) => {
    const { store, select, actions } = await setup()
    const untouched = store.items[1]
    if (id === 'drag')
      await actions.dragMove('10', store.selection.values)
    else
      await select(id)
    expect(store.items).toEqual([untouched])
    expect(store.items[0]).toBe(untouched)
    expect(store.total).toBe(1)
    expect(file.getFilesWithFallback).toHaveBeenCalledTimes(1)
  })

  it('操作失败不修改列表与选择态', async () => {
    const { store, select } = await setup()
    vi.mocked(file.starFiles).mockResolvedValue({ state: false } as never)
    const original = store.items
    await select('star')
    expect(store.items).toBe(original)
    expect(store.selection.count).toBe(1)
    expect(file.getFilesWithFallback).toHaveBeenCalledTimes(1)
  })

  it('设置快捷入口只刷新快捷入口数据', async () => {
    const { store, select } = await setup()
    store.selection.radio(item('', { fc: 0, cid: 'folder' }))
    const original = store.items
    await select('shortcut')
    expect(file.setShortcuts).toHaveBeenCalledWith({ file_id: 'folder', op: 'add' })
    expect(store.items).toBe(original)
    expect(file.getFilesWithFallback).toHaveBeenCalledTimes(1)
  })

  it('操作期间切换目录不更新新列表或清除新选择', async () => {
    const { store, select } = await setup()
    let resolve!: (value: Awaited<ReturnType<typeof file.starFiles>>) => void
    vi.mocked(file.starFiles).mockReturnValueOnce(new Promise((done) => {
      resolve = done
    }))
    const pending = select('star')
    navCid.value = '10'
    await vi.waitFor(() => expect(file.getFilesWithFallback).toHaveBeenCalledTimes(2))
    store.selection.radio(store.items[1]!)
    const selected = store.selection.values
    resolve({ state: true } as never)
    await pending
    expect(store.items[0]?.m).toBe(0)
    expect(store.selection.values).toEqual(selected)
  })

  it('标签全部失败时不修改列表与选择态', async () => {
    const { store, select } = await setup()
    const original = store.items
    const selected = store.selection.values
    useTagStore().tags = [{ id: 'tag', name: '标签', color: '#fff', sort: 0 }]
    vi.mocked(drive115.tag.setFileLabels).mockResolvedValue({ state: false } as never)
    await select('tag')
    const dialog = modal.open.mock.calls[modal.open.mock.calls.length - 1]![0]
    dialog.content().props.state.checked.add('tag')
    await dialog.onConfirm()
    expect(store.items).toBe(original)
    expect(store.selection.values).toEqual(selected)
    expect(file.getFilesWithFallback).toHaveBeenCalledTimes(1)
  })

  it('标签部分成功只更新成功条目并保留失败项选择', async () => {
    const { store, select } = await setup()
    const failed = store.items[1]
    store.selection.selectAll(store.items)
    useTagStore().tags = [{ id: 'tag', name: '标签', color: '#fff', sort: 0 }]
    vi.mocked(drive115.tag.setFileLabels).mockImplementation(async id => ({ state: id === 'a' }) as never)
    await select('tag')
    const dialog = modal.open.mock.calls[modal.open.mock.calls.length - 1]![0]
    dialog.content().props.state.checked.add('tag')
    await dialog.onConfirm()
    expect(store.items[0]?.fl).toEqual([expect.objectContaining({ id: 'tag', name: '标签' })])
    expect(store.items[1]).toBe(failed)
    expect(store.selection.values).toEqual([failed])
    expect(file.getFilesWithFallback).toHaveBeenCalledTimes(1)
  })
})
