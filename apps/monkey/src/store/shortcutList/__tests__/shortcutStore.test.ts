import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { drive115 } from '@/utils/drive115Instance'
import { useShortcutStore } from '../index'

vi.mock('@/utils/drive115Instance', () => ({
  drive115: {
    file: {
      getShortcuts: vi.fn(),
      setShortcuts: vi.fn(),
      sortShortcut: vi.fn(),
    },
  },
}))

const file = drive115.file

beforeEach(() => {
  setActivePinia(createPinia())
  vi.clearAllMocks()
})

describe('useShortcutStore', () => {
  it('loads the server shortcut entries in their returned order', async () => {
    vi.mocked(file.getShortcuts).mockResolvedValue({
      state: true,
      code: 0,
      message: '',
      data: {
        list: [
          { file_id: '1002', file_name: '电影', sort: '2' },
          { file_id: '1001', file_name: '动漫', sort: '1' },
        ],
      },
    })

    const store = useShortcutStore()
    await store.load()

    expect(store.items).toEqual([
      { id: '1002', name: '电影', sort: '2' },
      { id: '1001', name: '动漫', sort: '1' },
    ])
    expect(store.loading).toBe(false)
    expect(store.error).toBeNull()
    expect(file.getShortcuts).toHaveBeenCalledWith()
  })

  it('sets a folder as a shortcut and reloads the server list', async () => {
    vi.mocked(file.getShortcuts)
      .mockResolvedValueOnce({
        state: true,
        code: 0,
        message: '',
        data: { list: [] },
      })
      .mockResolvedValueOnce({
        state: true,
        code: 0,
        message: '',
        data: { list: [{ file_id: '1002', file_name: '电影', sort: '1' }] },
      })
    vi.mocked(file.setShortcuts).mockResolvedValue({ state: true, code: 0, message: '' })
    const store = useShortcutStore()
    await store.load()

    await store.set('1002', true)

    expect(file.setShortcuts).toHaveBeenCalledWith({ file_id: '1002', op: 'add' })
    expect(store.items).toEqual([{ id: '1002', name: '电影', sort: '1' }])
    expect(file.getShortcuts).toHaveBeenCalledTimes(2)
  })

  it('reports whether a folder is currently a shortcut', async () => {
    vi.mocked(file.getShortcuts).mockResolvedValue({
      state: true,
      code: 0,
      message: '',
      data: { list: [{ file_id: '1002', file_name: '电影', sort: '1' }] },
    })
    const store = useShortcutStore()
    await store.load()

    expect(store.has('1002')).toBe(true)
    expect(store.has('1001')).toBe(false)
  })

  it('unsets a shortcut and reloads the server list', async () => {
    vi.mocked(file.getShortcuts)
      .mockResolvedValueOnce({
        state: true,
        code: 0,
        message: '',
        data: { list: [{ file_id: '1002', file_name: '电影', sort: '1' }] },
      })
      .mockResolvedValueOnce({
        state: true,
        code: 0,
        message: '',
        data: { list: [] },
      })
    vi.mocked(file.setShortcuts).mockResolvedValue({ state: true, code: 0, message: '' })
    const store = useShortcutStore()
    await store.load()

    await store.set('1002', false)

    expect(file.setShortcuts).toHaveBeenCalledWith({ file_id: '1002', op: 'delete' })
    expect(store.items).toEqual([])
  })

  it.each([
    {
      title: 'moves a shortcut downward after the target',
      source: '1001',
      target: '1003',
      sort: 0.99,
      list: [
        { file_id: '1002', file_name: '电影', sort: '2' },
        { file_id: '1003', file_name: '音乐', sort: '1' },
        { file_id: '1001', file_name: '动漫', sort: '0.99' },
      ],
    },
    {
      title: 'moves a shortcut upward before the target',
      source: '1003',
      target: '1001',
      sort: 3.01,
      list: [
        { file_id: '1003', file_name: '音乐', sort: '3.01' },
        { file_id: '1001', file_name: '动漫', sort: '3' },
        { file_id: '1002', file_name: '电影', sort: '2' },
      ],
    },
  ])('$title', async ({ source, target, sort, list }) => {
    vi.mocked(file.getShortcuts)
      .mockResolvedValueOnce({
        state: true,
        code: 0,
        message: '',
        data: {
          list: [
            { file_id: '1001', file_name: '动漫', sort: '3' },
            { file_id: '1002', file_name: '电影', sort: '2' },
            { file_id: '1003', file_name: '音乐', sort: '1' },
          ],
        },
      })
      .mockResolvedValueOnce({
        state: true,
        code: 0,
        message: '',
        data: { list },
      })
    vi.mocked(file.sortShortcut).mockResolvedValue({ state: true, code: 0, message: '' })
    const store = useShortcutStore()
    await store.load()

    await store.move(source, target)

    expect(file.sortShortcut).toHaveBeenCalledWith({ file_id: source, sort })
    expect(store.items.map(item => item.id)).toEqual(list.map(item => item.file_id))
    expect(file.getShortcuts).toHaveBeenCalledTimes(2)
  })

  it('keeps the newest shortcut list when an older load finishes late', async () => {
    type Response = Awaited<ReturnType<typeof file.getShortcuts>>
    let resolveOld!: (response: Response) => void
    vi.mocked(file.getShortcuts)
      .mockReturnValueOnce(new Promise((resolve) => {
        resolveOld = resolve
      }))
      .mockResolvedValueOnce({
        state: true,
        code: 0,
        message: '',
        data: { list: [{ file_id: '1002', file_name: '电影', sort: '2' }] },
      })
    const store = useShortcutStore()
    const old = store.load()

    await store.load()
    resolveOld({
      state: true,
      code: 0,
      message: '',
      data: { list: [{ file_id: '1001', file_name: '动漫', sort: '1' }] },
    })
    await old

    expect(store.items).toEqual([{ id: '1002', name: '电影', sort: '2' }])
  })
})
