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
}))
vi.mock('@115master/ui', async (original) => {
  const actual = await original<typeof import('@115master/ui')>()
  return {
    ...actual,
    useToast: () => ({ error: modal.error }),
  }
})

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
vi.mock('@vueuse/core', async original => ({
  ...await original<typeof import('@vueuse/core')>(),
  useStorage: (key: string, defaultValue: unknown) => ref(
    key === '115Master_drive_list_load_mode'
      ? storage.mode
      : key === '115Master_file_page_size' ? storage.size : defaultValue,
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
  modal.open.mockImplementation((options) => {
    let close!: () => void
    const closed = new Promise<void>(resolve => close = resolve)
    if (options.label === '重命名') {
      void Promise.resolve().then(async () => {
        options.content().props.onInput('renamed')
        await options.content().props.onSubmit()
      })
    }
    return { closed, close }
  })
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
    dialog.content().props.onUpdateValue(['tag'])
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
    dialog.content().props.onUpdateValue(['tag'])
    await dialog.onConfirm()
    expect(store.items[0]?.fl).toEqual([expect.objectContaining({ id: 'tag', name: '标签' })])
    expect(store.items[1]).toBe(failed)
    expect(store.selection.values).toEqual([failed])
    expect(file.getFilesWithFallback).toHaveBeenCalledTimes(1)
  })

  it('向文件和文件夹追加标签，保留各自已有标签并跳过已包含目标的项', async () => {
    const { store } = await setup()
    const originalLabel = { id: 'existing', name: '原有标签', color: '#123456', sort: '0', create_time: 0, update_time: 0 }
    const targetLabel = { id: 'target', name: '待看', color: '#654321', sort: '1', create_time: 0, update_time: 0 }
    store.items[0]!.fl = [originalLabel]
    store.items[1]!.fl = [targetLabel]
    store.items[1]!.fc = 0
    store.items[1]!.cid = 'folder'
    useTagStore().tags = [{ id: 'target', name: '待看', color: '#654321', sort: 1 }]
    const untouched = store.items[1]

    await useTagAction().addTag(store.items, 'target')

    expect(drive115.tag.setFileLabels).toHaveBeenCalledExactlyOnceWith('a', ['existing', 'target'])
    expect(store.items[0]?.fl).toEqual([originalLabel, targetLabel])
    expect(store.items[1]).toBe(untouched)
    expect(modal.open).not.toHaveBeenCalled()
    expect(file.getFilesWithFallback).toHaveBeenCalledTimes(1)
  })

  it('拖到标签后部分成功只更新成功项，并保留失败项供重试', async () => {
    const { store } = await setup()
    useTagStore().tags = [{ id: 'tag', name: '标签', color: '#fff', sort: 0 }]
    store.selection.selectAll(store.items)
    const failed = store.items[1]!
    vi.mocked(drive115.tag.setFileLabels).mockImplementation(async id => ({ state: id === 'a' }) as never)

    await useTagAction().addTag(store.items, 'tag')

    expect(store.items[0]?.fl).toEqual([expect.objectContaining({ id: 'tag' })])
    expect(store.items[1]).toBe(failed)
    expect(store.selection.values).toEqual([failed])
    expect(modal.error).toHaveBeenCalledWith('1 个文件打标签失败：file-b')
  })

  it('拖到标签后全部失败时保留列表与选择', async () => {
    const { store } = await setup()
    useTagStore().tags = [{ id: 'tag', name: '标签', color: '#fff', sort: 0 }]
    vi.mocked(drive115.tag.setFileLabels).mockResolvedValue({ state: false } as never)
    const original = store.items
    const selected = store.selection.values

    await useTagAction().addTag(store.items, 'tag')

    expect(store.items).toBe(original)
    expect(store.selection.values).toEqual(selected)
    expect(modal.error).toHaveBeenCalledWith('2 个文件打标签失败：a.mp4、file-b')
  })

  it('追加标签期间离开目录，不修改新列表与新选择', async () => {
    const { store } = await setup()
    useTagStore().tags = [{ id: 'tag', name: '标签', color: '#fff', sort: 0 }]
    let resolve!: (value: Awaited<ReturnType<typeof drive115.tag.setFileLabels>>) => void
    vi.mocked(drive115.tag.setFileLabels).mockReturnValueOnce(new Promise((done) => {
      resolve = done
    }))
    const pending = useTagAction().addTag([store.items[0]!], 'tag')
    navCid.value = '10'
    await vi.waitFor(() => expect(file.getFilesWithFallback).toHaveBeenCalledTimes(2))
    store.selection.radio(store.items[1]!)
    const original = store.items
    const selected = store.selection.values
    resolve({ state: true } as never)
    await pending

    expect(store.items).toBe(original)
    expect(store.items[0]?.fl).toBeUndefined()
    expect(store.selection.values).toEqual(selected)
  })

  it('同一文件正在写入标签时明确阻止并发覆盖，完成后重试保留新标签', async () => {
    const { store } = await setup()
    useTagStore().tags = [
      { id: 'first', name: '待看', color: '#123456', sort: 0 },
      { id: 'second', name: '工作', color: '#654321', sort: 1 },
    ]
    let resolve!: (value: Awaited<ReturnType<typeof drive115.tag.setFileLabels>>) => void
    vi.mocked(drive115.tag.setFileLabels).mockReturnValueOnce(new Promise((done) => {
      resolve = done
    }))
    const action = useTagAction()
    const pending = action.addTag([store.items[0]!], 'first')

    await action.addTag([store.items[0]!], 'second')

    expect(drive115.tag.setFileLabels).toHaveBeenCalledExactlyOnceWith('a', ['first'])
    expect(modal.error).toHaveBeenCalledWith('部分文件正在更新标签，请稍后重试')
    resolve({ state: true } as never)
    await pending
    await action.addTag([store.items[0]!], 'second')

    expect(drive115.tag.setFileLabels).toHaveBeenLastCalledWith('a', ['first', 'second'])
    expect(store.items[0]?.fl?.map(tag => tag.id)).toEqual(['first', 'second'])
  })
})
