// @vitest-environment jsdom

import type { Share } from '@115master/drive115'
import type { ModalService } from '@115master/ui'
import { createModalService, createToastService, ModalHost, PopupHost, ToastHost } from '@115master/ui'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, defineComponent, h, nextTick, ref } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import { createDriveHistory } from '@/app/driveHistory'

const getLabels = vi.hoisted(() => vi.fn())
const editLabel = vi.hoisted(() => vi.fn())
const deleteLabel = vi.hoisted(() => vi.fn())
const setFileLabels = vi.hoisted(() => vi.fn())
const getFilesWithFallback = vi.hoisted(() => vi.fn())
const searchFiles = vi.hoisted(() => vi.fn())

vi.mock('@/utils/drive115Instance', () => ({
  drive115: {
    tag: { getLabels, editLabel, deleteLabel, setFileLabels },
    file: {
      getFilesWithFallback,
      searchFiles,
      setFilesOrder: vi.fn(),
    },
  },
}))

vi.mock('@/icons', async (importOriginal) => {
  const icons = await importOriginal<typeof import('@/icons')>()
  return {
    ...icons,
    Icon: defineComponent({ setup: () => () => h('i') }),
  }
})

const { default: TagFilterOptions } = await import('../TagFilterOptions')
const { default: TagFilterSelector } = await import('../TagFilterSelector')
const { useTagStore } = await import('@/store/tagList')
const { useTagAction } = await import('@/hooks/useDriveAction/useTagAction')
const { createDriveSession } = await import('@/store/driveList')

const apps: ReturnType<typeof createApp>[] = []

function createService() {
  return createModalService({
    messages: {
      confirm: '确认',
      cancel: '取消',
      inputLabel: '输入',
      requiredError: '必填',
    },
    onError: () => {},
  })
}

function mountWithHosts(render: () => ReturnType<typeof h>, service: ModalService = createService()) {
  const pinia = createPinia()
  setActivePinia(pinia)
  const host = document.createElement('div')
  document.body.append(host)
  const app = createApp({
    setup: () => () => h(PopupHost, null, {
      default: () => h(ToastHost, { service: createToastService() }, {
        default: () => h(ModalHost, { service }, {
          default: render,
        }),
      }),
    }),
  })
  app.use(pinia)
  app.mount(host)
  apps.push(app)
  return { host, service, pinia }
}

function makeFile(fid: string, fl: Share.Entity.FilesItem['fl'] = []): Share.Entity.FilesItem {
  return {
    fid,
    cid: '0',
    pid: '0',
    n: `file-${fid}`,
    ns: `file-${fid}`,
    fc: 1,
    pc: fid,
    fl,
  } as Share.Entity.FilesItem
}

function filesRes(items: Share.Entity.FilesItem[] = []) {
  return {
    state: true,
    code: 0,
    message: '',
    count: items.length,
    file_count: items.length,
    folder_count: 0,
    offset: 0,
    cur: 1,
    data: items,
    path: [{ cid: '0', name: '根目录', aid: '0', pid: '', isp: '', iss: '', fv: '', fvs: '', p_cid: '' }],
    order: 'user_ptime',
    is_asc: 0,
    fc_mix: 0,
  }
}

beforeEach(() => {
  Object.defineProperties(HTMLDialogElement.prototype, {
    showModal: {
      configurable: true,
      value(this: HTMLDialogElement) { this.open = true },
    },
    close: {
      configurable: true,
      value(this: HTMLDialogElement) { this.open = false },
    },
  })
  if (!document.elementFromPoint) {
    Object.defineProperty(document, 'elementFromPoint', {
      configurable: true,
      value: () => document.body,
    })
  }
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      matches: true,
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })),
  })
  getFilesWithFallback.mockResolvedValue(filesRes())
  searchFiles.mockResolvedValue(filesRes())
})

afterEach(() => {
  apps.splice(0).forEach(app => app.unmount())
  document.body.replaceChildren()
  Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal')
  Reflect.deleteProperty(HTMLDialogElement.prototype, 'close')
  vi.clearAllMocks()
})

describe('tag filter options', () => {
  it('keeps checkbox changes as a draft until the user applies them', async () => {
    getLabels.mockResolvedValue({
      state: true,
      data: {
        total: 2,
        list: [
          { id: '1', name: '电影', color: '#FF4B30' },
          { id: '2', name: '4K', color: '#2670FC' },
        ],
      },
    })
    const apply = vi.fn()
    const { host } = mountWithHosts(() => h(TagFilterOptions, {
      value: ['2'],
      onApply: apply,
    }))

    await vi.waitFor(() => expect(host.querySelectorAll('input[type="checkbox"]')).toHaveLength(2))
    expect(host.textContent).not.toContain('结果需同时包含所有已选标签')
    const movie = [...host.querySelectorAll('label')]
      .find(label => label.textContent?.includes('电影'))
    const checkbox = movie?.querySelector<HTMLInputElement>('input')
    if (!checkbox)
      throw new Error('电影标签复选框未渲染')
    checkbox.checked = true
    checkbox.dispatchEvent(new Event('change', { bubbles: true }))
    await nextTick()

    expect(apply).not.toHaveBeenCalled()
    host.querySelector<HTMLButtonElement>('button[data-apply-tags]')?.click()
    expect(apply).toHaveBeenCalledOnce()
    expect(apply).toHaveBeenCalledWith(['1', '2'])
  })

  it('cancels the draft without applying it', async () => {
    getLabels.mockResolvedValue({
      state: true,
      data: { total: 1, list: [{ id: '1', name: '电影', color: '#FF4B30' }] },
    })
    const apply = vi.fn()
    const cancel = vi.fn()
    const { host } = mountWithHosts(() => h(TagFilterOptions, {
      value: [],
      onApply: apply,
      onCancel: cancel,
    }))

    await vi.waitFor(() => expect(host.querySelectorAll('input[type="checkbox"]')).toHaveLength(1))
    host.querySelector<HTMLInputElement>('input[type="checkbox"]')?.click()
    host.querySelector<HTMLButtonElement>('button[data-cancel-tags]')?.click()

    expect(cancel).toHaveBeenCalledOnce()
    expect(apply).not.toHaveBeenCalled()
  })

  it('opens the shared menu from the more button and contextmenu without changing selection', async () => {
    getLabels.mockResolvedValue({
      state: true,
      data: {
        total: 2,
        list: [
          { id: '1', name: '电影', color: '#FF4B30' },
          { id: '2', name: '4K', color: '#2670FC' },
        ],
      },
    })
    const onUpdateValue = vi.fn()
    const { host } = mountWithHosts(() => h(TagFilterOptions, {
      value: ['2'],
      onUpdateValue,
    }))

    await vi.waitFor(() => expect(host.querySelectorAll('li')).toHaveLength(2))
    const moreButton = host.querySelector<HTMLButtonElement>('button[aria-label="更多操作：电影"]')
    if (!moreButton)
      throw new Error('更多按钮未渲染')
    expect(moreButton.closest('label')).toBeNull()
    expect(moreButton.getAttribute('aria-haspopup')).toBe('menu')
    expect(moreButton.getAttribute('aria-expanded')).toBe('false')

    moreButton.click()
    await vi.waitFor(() => expect(document.querySelector('[role="menu"][aria-label="标签操作"]')).not.toBeNull())
    expect(moreButton.getAttribute('aria-expanded')).toBe('true')
    expect(host.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')[0]!.checked).toBe(false)
    expect(onUpdateValue).not.toHaveBeenCalled()
    expect([...document.querySelectorAll('[role="menuitem"]')].map(item => item.textContent?.trim())).toEqual(['编辑', '删除'])

    moreButton.click()
    await vi.waitFor(() => expect(document.querySelector('[role="menu"][aria-label="标签操作"]')).toBeNull())

    const parentContext = vi.fn()
    host.addEventListener('contextmenu', parentContext)
    const firstRow = host.querySelector('li')!
    const contextEvent = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 48, clientY: 64 })
    firstRow.dispatchEvent(contextEvent)
    await vi.waitFor(() => expect(document.querySelector('[role="menu"][aria-label="标签操作"]')).not.toBeNull())

    expect(contextEvent.defaultPrevented).toBe(true)
    expect(parentContext).not.toHaveBeenCalled()
    expect(host.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')[0]!.checked).toBe(false)
    expect(onUpdateValue).not.toHaveBeenCalled()
  })

  it('teleports pointer menu into modal root and keeps Enter on button/menu from confirming the modal', async () => {
    getLabels.mockResolvedValue({
      state: true,
      data: { total: 1, list: [{ id: '1', name: '电影', color: '#FF4B30' }] },
    })
    const onConfirm = vi.fn()
    const service = createService()
    mountWithHosts(() => h('div'), service)

    service.open({
      title: '打标签',
      onConfirm,
      content: () => h(TagFilterOptions, { value: ['1'], actions: false }),
    })

    await vi.waitFor(() => expect(document.querySelector('dialog button[aria-label="更多操作：电影"]')).not.toBeNull())
    const dialog = document.querySelector('dialog')!
    const moreButton = dialog.querySelector<HTMLButtonElement>('button[aria-label="更多操作：电影"]')!

    moreButton.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
    await nextTick()
    expect(onConfirm).not.toHaveBeenCalled()
    expect(dialog.open).toBe(true)

    const row = dialog.querySelector('li')!
    row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 30, clientY: 40 }))
    await vi.waitFor(() => expect(dialog.querySelector('[role="menu"][aria-label="标签操作"]')).not.toBeNull())

    const editItem = dialog.querySelector<HTMLButtonElement>('[data-ui-action-menu-item="edit"]')!
    editItem.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
    await nextTick()
    expect(onConfirm).not.toHaveBeenCalled()
    expect(dialog.open).toBe(true)
  })

  it('keeps desktop TagFilterSelector panel and draft open across editing a tag', async () => {
    getLabels.mockResolvedValue({
      state: true,
      data: {
        total: 2,
        list: [
          { id: '1', name: '电影', color: '#FF4B30' },
          { id: '2', name: '4K', color: '#2670FC' },
        ],
      },
    })
    editLabel.mockResolvedValue({ state: true })
    const apply = vi.fn()
    const { host } = mountWithHosts(() => h(TagFilterSelector, {
      value: ['2'],
      onApply: apply,
      onManage: vi.fn(),
    }))

    host.querySelector<HTMLButtonElement>('button[aria-label^="筛选标签"]')?.click()
    await vi.waitFor(() => expect(document.querySelectorAll('[data-ui-responsive-panel="dropdown"] input[type="checkbox"]')).toHaveLength(2))

    const movieCheckbox = document.querySelectorAll<HTMLInputElement>('[data-ui-responsive-panel="dropdown"] input[type="checkbox"]')[0]!
    movieCheckbox.checked = true
    movieCheckbox.dispatchEvent(new Event('change', { bubbles: true }))
    await nextTick()

    const moreButton = document.querySelector<HTMLButtonElement>('button[aria-label="更多操作：4K"]')!
    moreButton.click()
    await vi.waitFor(() => expect(document.querySelector('[data-ui-action-menu-item="edit"]')).not.toBeNull())

    document.querySelector<HTMLButtonElement>('[data-ui-action-menu-item="edit"]')!.click()
    await vi.waitFor(() => expect(document.querySelector('dialog')?.open).toBe(true))

    const nameInput = document.querySelector<HTMLInputElement>('dialog input[type="text"], dialog input:not([type])')!
    nameInput.value = '超清4K'
    nameInput.dispatchEvent(new Event('input', { bubbles: true }))
    await nextTick()

    const saveButton = [...document.querySelectorAll('dialog button')]
      .find(button => button.textContent?.includes('保存')) as HTMLButtonElement
    saveButton.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 1 }))
    saveButton.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, button: 0, pointerId: 1 }))
    saveButton.click()

    await vi.waitFor(() => expect(editLabel).toHaveBeenCalledWith({ id: '2', name: '超清4K', color: '#2670FC' }))
    await vi.waitFor(() => expect(document.querySelector('dialog')).toBeNull())

    const panel = document.querySelector('[data-ui-responsive-panel="dropdown"]')
    expect(panel).not.toBeNull()
    expect(panel!.textContent).toContain('超清4K')
    panel!.querySelector<HTMLButtonElement>('button[data-apply-tags]')!.click()
    expect(apply).toHaveBeenCalledExactlyOnceWith(['1', '2'])
  })

  it('prunes deleted tags from draft while preserving unknown unseen ids and failed deletions', async () => {
    getLabels.mockResolvedValue({
      state: true,
      data: {
        total: 2,
        list: [
          { id: '1', name: '电影', color: '#FF4B30' },
          { id: '2', name: '4K', color: '#2670FC' },
        ],
      },
    })
    deleteLabel.mockImplementation(async ({ id }: { id: string }) => (
      id === '1' ? { state: true } : { state: false, message: '删除失败' }
    ))

    const onUpdateValue = vi.fn()
    const apply = vi.fn()
    const { host } = mountWithHosts(() => h(TagFilterOptions, {
      value: ['1', '2', 'unseen-99'],
      onUpdateValue,
      onApply: apply,
    }))

    await vi.waitFor(() => expect(host.querySelectorAll('li')).toHaveLength(2))

    host.querySelector<HTMLButtonElement>('button[aria-label="更多操作：4K"]')!.click()
    await vi.waitFor(() => expect(document.querySelector('[data-ui-action-menu-item="delete"]')).not.toBeNull())
    document.querySelector<HTMLButtonElement>('[data-ui-action-menu-item="delete"]')!.click()
    await vi.waitFor(() => expect(document.querySelector('dialog')?.open).toBe(true))
    const failConfirm = [...document.querySelectorAll('dialog button')]
      .find(button => button.textContent?.trim() === '删除') as HTMLButtonElement
    failConfirm.click()
    await vi.waitFor(() => expect(deleteLabel).toHaveBeenCalledWith({ id: '2' }))
    await vi.waitFor(() => expect(document.querySelector('dialog')).toBeNull())
    expect(onUpdateValue).not.toHaveBeenCalled()

    host.querySelector<HTMLButtonElement>('button[aria-label="更多操作：电影"]')!.click()
    await vi.waitFor(() => expect(document.querySelector('[data-ui-action-menu-item="delete"]')).not.toBeNull())
    document.querySelector<HTMLButtonElement>('[data-ui-action-menu-item="delete"]')!.click()
    await vi.waitFor(() => expect(document.querySelector('dialog')?.open).toBe(true))
    const okConfirm = [...document.querySelectorAll('dialog button')]
      .find(button => button.textContent?.trim() === '删除') as HTMLButtonElement
    okConfirm.click()
    await vi.waitFor(() => expect(deleteLabel).toHaveBeenCalledWith({ id: '1' }))
    await vi.waitFor(() => expect(document.querySelector('dialog')).toBeNull())

    expect(onUpdateValue).toHaveBeenLastCalledWith(['2', 'unseen-99'])
    host.querySelector<HTMLButtonElement>('button[data-apply-tags]')!.click()
    expect(apply).toHaveBeenCalledExactlyOnceWith(['2', 'unseen-99'])
  })

  it('prevents useTagAction from resurrecting deleted single-file tags while keeping unseen ids', async () => {
    getLabels.mockResolvedValue({
      state: true,
      data: {
        total: 3,
        list: [
          { id: 't1', name: '共同', color: '#FF4B30' },
          { id: 't2', name: '仅文件A', color: '#2670FC' },
          { id: 't3', name: '新增', color: '#43BA80' },
        ],
      },
    })
    deleteLabel.mockResolvedValue({ state: true })
    setFileLabels.mockResolvedValue({ state: true })

    let action!: ReturnType<typeof useTagAction>
    const Harness = defineComponent({
      setup() {
        action = useTagAction({ onApplied: vi.fn() })
        return () => h('div')
      },
    })
    mountWithHosts(() => h(Harness))

    const fileA = makeFile('A', [
      { id: 't1', name: '共同', color: '#FF4B30', sort: '0', create_time: 0, update_time: 0 },
      { id: 't2', name: '仅文件A', color: '#2670FC', sort: '1', create_time: 0, update_time: 0 },
      { id: 'unseen', name: '未加载', color: '#000000', sort: '2', create_time: 0, update_time: 0 },
    ])
    const fileB = makeFile('B', [
      { id: 't1', name: '共同', color: '#FF4B30', sort: '0', create_time: 0, update_time: 0 },
    ])

    void action.tagBatch([fileA, fileB])
    await vi.waitFor(() => expect(document.querySelectorAll('dialog li')).toHaveLength(3))

    const store = useTagStore()
    await store.remove('t2')
    await nextTick()

    const newTagRow = [...document.querySelectorAll('dialog label')]
      .find(label => label.textContent?.includes('新增'))!
    const checkbox = newTagRow.querySelector<HTMLInputElement>('input')!
    checkbox.checked = true
    checkbox.dispatchEvent(new Event('change', { bubbles: true }))
    await nextTick()

    const applyButton = [...document.querySelectorAll('dialog button')]
      .find(button => button.textContent?.trim() === '应用') as HTMLButtonElement
    applyButton.click()

    await vi.waitFor(() => expect(setFileLabels).toHaveBeenCalledTimes(2))
    await vi.waitFor(() => expect(document.querySelector('dialog')).toBeNull())
    expect(setFileLabels).toHaveBeenCalledWith('A', ['t1', 'unseen', 't3'])
    expect(setFileLabels).toHaveBeenCalledWith('B', ['t1', 't3'])

    setFileLabels.mockClear()
    await action.addTag([fileA], 't3')
    expect(setFileLabels).toHaveBeenCalledExactlyOnceWith('A', ['t1', 'unseen', 't3'])
  })

  it('drops deleted tag from active drive filter queries without wiping draft or unseen tags', async () => {
    getLabels.mockResolvedValue({
      state: true,
      data: {
        total: 2,
        list: [
          { id: '1', name: '电影', color: '#FF4B30' },
          { id: '2', name: '4K', color: '#2670FC' },
        ],
      },
    })
    deleteLabel.mockResolvedValue({ state: true })

    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{ name: 'drive', path: '/drive/:area?/:cid?', component: {} }],
    })
    await router.push('/drive/0?tags=1,unseen')

    const driveStoreRef = ref<ReturnType<typeof createDriveSession>>()
    const Harness = defineComponent({
      setup() {
        const history = createDriveHistory(router)
        const drive = createDriveSession(history.current.value!, router)
        driveStoreRef.value = drive
        return () => h(TagFilterOptions, {
          value: drive.tagIds,
          onApply: drive.changeTags,
        })
      },
    })
    const { host } = mountWithHosts(() => h(Harness))

    await vi.waitFor(() => expect(host.querySelectorAll('li')).toHaveLength(2))
    await vi.waitFor(() => expect(searchFiles).toHaveBeenLastCalledWith(
      expect.objectContaining({ file_label: '1,unseen' }),
      expect.anything(),
    ))

    const checkbox2 = host.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')[1]!
    checkbox2.checked = true
    checkbox2.dispatchEvent(new Event('change', { bubbles: true }))
    await nextTick()

    await useTagStore().remove('1')
    await vi.waitFor(() => expect(driveStoreRef.value?.tagIds).toEqual(['unseen']))
    await vi.waitFor(() => expect(searchFiles).toHaveBeenLastCalledWith(
      expect.objectContaining({ file_label: 'unseen' }),
      expect.anything(),
    ))

    expect(host.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')[0]!.checked).toBe(true)

    await router.replace('/drive/0?tags=2')
    await vi.waitFor(() => expect(driveStoreRef.value?.tagIds).toEqual(['2']))
    getFilesWithFallback.mockClear()
    await useTagStore().remove('2')
    await vi.waitFor(() => expect(driveStoreRef.value?.tagIds).toEqual([]))
    await vi.waitFor(() => expect(getFilesWithFallback).toHaveBeenCalled())
    await vi.waitFor(() => expect(driveStoreRef.value?.path[0]?.name).toBe('全部文件'))
  })
})
