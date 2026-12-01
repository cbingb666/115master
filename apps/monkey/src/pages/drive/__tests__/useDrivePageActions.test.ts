import type { Share } from '@115master/drive115'
import { describe, expect, it, vi } from 'vitest'
import { isVNode, reactive, toValue } from 'vue'
import { router } from '@/app/router'
import { useDrivePageActions } from '../useDrivePageActions'

vi.mock('@/app/router', () => ({
  router: { currentRoute: { value: { name: 'drive' } }, push: vi.fn() },
}))

type DriveAction = Parameters<typeof useDrivePageActions>[1]
type DriveStore = Parameters<typeof useDrivePageActions>[0]

function item(values: Partial<Share.Entity.FilesItem> = {}) {
  return {
    fid: '1',
    n: 'file.mp4',
    ...values,
  } as Share.Entity.FilesItem
}

function setup() {
  vi.mocked(router.push).mockClear()
  const selected = reactive([item({ is_top: 1, m: 1 })])
  const afterAction = vi.fn(() => Promise.resolve())
  const store = reactive({
    nav: { cid: '10', area: 'all' },
    query: { tags: '' },
    path: [{ cid: '10', name: '目录' }],
    prevLevel: { cid: '5' },
    selection: {
      count: 1,
      values: selected,
    },
    afterAction,
    beginRefresh: () => afterAction,
    beginMutation: () => vi.fn(async () => true),
  }) as unknown as DriveStore
  const mocks = {
    newFolder: vi.fn(() => Promise.resolve(true)),
    topBatch: vi.fn(() => Promise.resolve(true)),
    starBatch: vi.fn(() => Promise.resolve(true)),
    rateFiles: vi.fn(() => Promise.resolve()),
    moveBatch: vi.fn(() => Promise.resolve({ success: true, pid: '20' })),
    dragMove: vi.fn((_cid: string, _items: Share.Entity.FilesItem[], onConfirm?: () => void) => {
      onConfirm?.()
      return Promise.resolve(true)
    }),
    improve: vi.fn(() => Promise.resolve({ success: true, removed: false })),
    deleteBatch: vi.fn(() => Promise.resolve(true)),
    renameItem: vi.fn(() => Promise.resolve('renamed.mp4')),
    cloudDownload: vi.fn(() => Promise.resolve(true)),
    downloadBatch: vi.fn(),
    showItemInfo: vi.fn(),
    showFeedback: vi.fn(),
    tagBatch: vi.fn(() => Promise.resolve()),
    setShortcut: vi.fn(() => Promise.resolve(true)),
    accelerateItem: vi.fn(() => Promise.resolve({ submitted: false })),
  }
  const shortcuts = {
    has: vi.fn((id: string) => id === '1001'),
  }
  const actions = useDrivePageActions(store, mocks as unknown as DriveAction, shortcuts)

  function action(name: string) {
    return actions.groups.flat().find(item => item.id === name)!
  }

  return { action, actions, afterAction, mocks, selected, shortcuts, store }
}

describe('useDrivePageActions', () => {
  it('单项评分紧跟收藏，保存目标来自调用时的选项', async () => {
    const { actions, mocks, selected } = setup()
    selected[0] = item({ fc: 0, cid: 'folder', n: '旅行', score: 4 })
    const menu = actions.menuGroups.flat()
    const favoriteIndex = menu.findIndex(item => item.id === 'star')
    const favoriteIcon = menu[favoriteIndex]!.leading?.()
    expect(isVNode(favoriteIcon) && favoriteIcon.props?.name).toBe('ion:bookmark-outline')
    const rating = menu[favoriteIndex + 1]!
    expect(rating.id).toBe('rating')
    expect(toValue(rating.tone)).toBe('primary')
    expect(toValue(rating.visible)).toBe(true)
    const opened = rating.onSelect()
    selected.splice(0)
    await opened
    expect(mocks.rateFiles).toHaveBeenCalledExactlyOnceWith({ ids: ['folder'], label: '旅行', initialScore: 4 })
    expect(toValue(rating.visible)).toBe(false)
    selected.push(item({ fc: 0, cid: '0' }))
    expect(toValue(rating.visible)).toBe(false)
    selected[0] = item()
    expect(toValue(rating.visible)).toBe(true)
    expect(toValue(rating.tone)).toBe('default')
  })

  it('多选传递文件和文件夹 ID 以及共同评分，含根目录时隐藏入口', async () => {
    const { actions, mocks, selected } = setup()
    const rating = actions.menuGroups.flat().find(item => item.id === 'rating')!
    selected.splice(0, 1, item({ fc: 1, fid: '11', score: 4 }), item({ fc: 0, cid: '12', score: 4 }))
    expect(toValue(rating.visible)).toBe(true)
    expect(toValue(rating.tone)).toBe('primary')
    const opened = rating.onSelect()
    selected.splice(0, 1, item({ fc: 0, cid: '0' }))
    await opened
    expect(mocks.rateFiles).toHaveBeenCalledExactlyOnceWith({ ids: ['11', '12'], label: '已选 2 项', initialScore: 4 })
    expect(toValue(rating.visible)).toBe(false)
    await rating.onSelect()
    expect(mocks.rateFiles).toHaveBeenCalledOnce()
  })
  it.each([1, 0] as const)('为单选文件或文件夹提供反馈菜单，传递当前名称：fc=%s', (fc) => {
    const { actions, mocks, selected } = setup()
    selected[0] = item({ fc, fid: 'file', cid: 'folder', n: '示例 IPX-853' })
    const feedback = actions.menuGroups.flat().find(item => item.id === 'feedback')
    expect(feedback).toBeDefined()
    expect(toValue(feedback!.visible)).toBe(true)
    feedback!.onSelect()
    expect(mocks.showFeedback).toHaveBeenCalledExactlyOnceWith('示例 IPX-853')
    expect(actions.groups.flat().some(item => item.id === 'feedback')).toBe(false)
  })

  it.each([0, 2])('零选或多选不显示反馈，也不打开弹窗：%s', (count) => {
    const { actions, mocks, selected } = setup()
    selected.splice(0, selected.length, ...Array.from({ length: count }, () => item()))
    const feedback = actions.menuGroups.flat().find(item => item.id === 'feedback')!
    expect(toValue(feedback.visible)).toBe(false)
    feedback.onSelect()
    expect(mocks.showFeedback).not.toHaveBeenCalled()
  })

  it('聚合列表单选时从右键菜单打开文件或文件夹的所在目录', async () => {
    const { actions, selected, store } = setup()
    store.nav.area = 'search'
    selected[0] = item({ fc: 1, cid: '42' })
    const locate = actions.menuGroups[0]![0]!
    expect(locate.id).toBe('open-parent')
    expect(toValue(locate.visible)).toBe(true)
    await locate.onSelect()
    expect(router.push).toHaveBeenCalledWith({ name: 'drive', params: { cid: '42' } })

    selected[0] = item({ fc: 0, cid: '99', pid: '0' })
    await locate.onSelect()
    expect(router.push).toHaveBeenLastCalledWith({ name: 'drive', params: { cid: '' } })
    selected.push(item())
    expect(toValue(locate.visible)).toBe(false)
    selected.splice(1)
    selected[0] = item({ fc: 1, cid: '' })
    expect(toValue(locate.visible)).toBe(false)
    selected[0] = item({ fc: 1, cid: '42' })
    store.nav.area = 'all'
    expect(toValue(locate.visible)).toBe(false)
    store.nav.area = 'star'
    expect(toValue(locate.visible)).toBe(true)
    store.nav.area = 'all'
    store.query.tags = 'tag'
    expect(toValue(locate.visible)).toBe(true)
  })

  it('文件信息仅作用于单选目标，不修改选择或刷新列表', () => {
    const { action, mocks, selected, afterAction } = setup()
    action('info').onSelect()
    expect(mocks.showItemInfo).toHaveBeenCalledExactlyOnceWith(selected[0])
    expect(selected).toHaveLength(1)
    expect(afterAction).not.toHaveBeenCalled()
  })

  it.each([{ items: [] }, { items: [item(), item({ fid: '2' })] }, { items: [item({ fc: 0, cid: '0' })] }])('不为零选、多选或根目录提供信息入口：%j', ({ items }) => {
    const { action, selected } = setup()
    selected.splice(0, selected.length, ...items)
    expect(toValue(action('info').visible)).toBe(false)
  })

  it('已离开会话的提到上级操作完成后不改变当前导航', async () => {
    const { actions, mocks, store } = setup()
    store.beginMutation = () => async () => false
    mocks.improve.mockResolvedValueOnce({ success: true, removed: true })

    await actions.groups.flat().find(item => item.id === 'improve')!.onSelect!()

    expect(router.push).not.toHaveBeenCalled()
  })

  it('提供 ActionBar 与右键菜单共用的分组和状态', () => {
    const { action, actions } = setup()

    expect(actions.groups.map(group => group.map(item => item.id))).toEqual([
      ['top', 'star', 'tag', 'shortcut'],
      ['extract', 'accelerate', 'move', 'improve', 'rename'],
      ['download', 'info'],
      ['delete'],
    ])
    expect(toValue(action('top').label)).toBe('取消置顶')
    expect(toValue(action('star').label)).toBe('取消收藏')
    expect(toValue(action('top').tone)).toBe('primary')
    expect(toValue(action('star').tone)).toBe('primary')
    const favoriteIcon = action('star').leading?.()
    expect(isVNode(favoriteIcon) && favoriteIcon.props?.name).toBe('ion:bookmark')
    expect(toValue(action('improve').visible)).toBe(true)
    expect(toValue(action('rename').visible)).toBe(true)
  })

  it.each([
    { fc: 1 as const, ico: 'ZIP', pc: 'pick', visible: true },
    { fc: 1 as const, ico: 'mp4', pc: 'pick', visible: false },
    { fc: 0 as const, ico: 'zip', pc: 'pick', visible: false },
    { fc: 1 as const, ico: 'zip', pc: '', visible: false },
  ])('解压菜单根据压缩文件类型与提取码显示：$ico / $fc / $pc', (file) => {
    const { action, selected } = setup()
    selected[0] = item(file)
    expect(toValue(action('extract').visible)).toBe(file.visible)
  })

  it.each([
    { files: [item({ fc: 1, iv: 1, pc: 'pick', vdi: 0 })], visible: true },
    { files: [item({ fc: 1, iv: 1, pc: 'pick', vdi: 4 })], visible: false },
    { files: [item({ fc: 1, iv: 0, pc: 'pick', vdi: 0 })], visible: false },
    { files: [item({ fc: 0, cid: '20', iv: 0, pc: '' })], visible: false },
    { files: [item({ fc: 1, iv: 1, pc: '', vdi: 0 })], visible: false },
    { files: [item({ fc: 1, iv: 1, pc: 'p1', vdi: 0 }), item({ fc: 1, fid: '2', iv: 1, pc: 'p2', vdi: 0 })], visible: false },
    { files: [item({ fc: 1, iv: 1, pc: 'p1', vdi: 4 }), item({ fc: 1, fid: '2', iv: 1, pc: 'p2', vdi: 0 })], visible: false },
  ])('加速转码仅在单选一个未转码视频时显示', async ({ files, visible }) => {
    const { action, mocks, selected } = setup()
    selected.splice(0, selected.length, ...files)
    expect(toValue(action('accelerate').visible)).toBe(visible)
    if (visible) {
      await action('accelerate').onSelect()
      expect(mocks.accelerateItem).toHaveBeenCalledExactlyOnceWith(selected[0], undefined)
    }
  })

  it('把当前目录和选择态传给页面操作', async () => {
    const { action, actions, mocks, selected, store } = setup()

    await actions.newFolder()
    await actions.cloudDownload('magnet:?xt=test')
    await action('move').onSelect()
    await action('improve').onSelect()
    await action('rename').onSelect()

    expect(mocks.newFolder).toHaveBeenCalledWith('10')
    expect(mocks.cloudDownload).toHaveBeenCalledWith('10', store.path, 'magnet:?xt=test')
    expect(mocks.moveBatch).toHaveBeenCalledWith('10', selected)
    expect(mocks.improve).toHaveBeenCalledWith(selected, '5', store.path[0])
    expect(mocks.renameItem).toHaveBeenCalledWith(selected[0])
  })

  it('局部操作不刷新，标签操作沿用自身事务', async () => {
    const { action, afterAction, mocks } = setup()

    await action('top').onSelect()
    expect(afterAction).not.toHaveBeenCalled()

    afterAction.mockClear()
    mocks.topBatch.mockResolvedValue(false)
    await action('top').onSelect()
    expect(afterAction).not.toHaveBeenCalled()

    await action('tag').onSelect()
    expect(mocks.tagBatch).toHaveBeenCalledTimes(1)
    expect(afterAction).not.toHaveBeenCalled()
  })

  it('拖拽移动成功后局部更新并透传结果', async () => {
    const { actions, afterAction, mocks, selected } = setup()
    const onConfirm = vi.fn()

    await expect(actions.dragMove('20', selected, onConfirm)).resolves.toBe(true)
    expect(mocks.dragMove).toHaveBeenCalledWith('20', selected, onConfirm)
    expect(onConfirm).toHaveBeenCalledTimes(1)
    expect(afterAction).not.toHaveBeenCalled()

    afterAction.mockClear()
    mocks.dragMove.mockResolvedValue(false)
    await expect(actions.dragMove('30', selected)).resolves.toBe(false)
    expect(afterAction).not.toHaveBeenCalled()
  })

  it('offers a toggle shortcut action for one selected folder', async () => {
    const { action, afterAction, mocks, selected } = setup()
    selected[0] = item({ fc: 0, cid: '1001', n: '动漫' })

    expect(toValue(action('shortcut').visible)).toBe(true)
    expect(toValue(action('shortcut').label)).toBe('取消快捷入口')

    await action('shortcut').onSelect()

    expect(mocks.setShortcut).toHaveBeenCalledWith('1001', false)
    expect(afterAction).not.toHaveBeenCalled()
  })

  it('提升后原目录已删除时跳转上级，不再请求已删除目录的局部更新', async () => {
    const { action, mocks, store } = setup()
    mocks.improve.mockResolvedValue({ success: true, removed: true })
    const commit = vi.fn(async () => true)
    store.beginMutation = () => commit

    await action('improve').onSelect()

    expect(router.push).toHaveBeenCalledWith({ name: 'drive', params: { cid: '5' } })
    expect(commit).toHaveBeenCalledWith([])
  })

  it('提升期间已切换至其他目录时不强制跳转', async () => {
    const { action, mocks, store } = setup()
    mocks.improve.mockImplementation(async () => {
      store.nav.cid = '20'
      store.path.splice(0)
      return { success: true, removed: true }
    })

    await action('improve').onSelect()

    expect(router.push).not.toHaveBeenCalled()
  })
})
