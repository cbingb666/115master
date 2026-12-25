// @vitest-environment jsdom

import type { PreferenceSection } from '../sections'
import { createToastService, ModalHost, PopupHost, provideToastService } from '@115master/ui'
import { findByRole, fireEvent, getByLabelText, getByRole, queryByRole } from '@testing-library/dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, ref } from 'vue'
import { createLocalizedModalService } from '@/app/modal'
import { readMagnetSettings } from '@/magnet/settings'
import { drive115 } from '@/utils/drive115Instance'
import { resetPreferencesDialog, usePreferencesDialog } from '../dialog'
import MagnetPreferences from '../MagnetPreferences'
import PreferencesContent from '../PreferencesContent'
import { PreferencesDialog } from '../PreferencesDialog'

const gm = vi.hoisted(() => {
  const store = new Map<string, unknown>()
  const listeners = new Map<number, (key: string, prev: unknown, next: unknown) => void>()
  let nextId = 1
  return {
    store,
    listeners,
    reset() {
      store.clear()
      listeners.clear()
      nextId = 1
    },
    getValue(key: string, fallback: unknown) {
      return store.has(key) ? store.get(key) : fallback
    },
    setValue(key: string, value: unknown) {
      const prev = store.get(key)
      store.set(key, value)
      for (const cb of [...listeners.values()])
        cb(key, prev, value)
    },
    addListener(_key: string, cb: (key: string, prev: unknown, next: unknown) => void) {
      const id = nextId++
      listeners.set(id, cb)
      return id
    },
    removeListener(id: number) {
      listeners.delete(id)
    },
  }
})

const pickerMock = vi.hoisted(() => ({
  pick: vi.fn(),
}))

vi.mock('$', () => ({
  GM_getValue: gm.getValue,
  GM_setValue: gm.setValue,
  GM_deleteValue: (key: string) => gm.store.delete(key),
  GM_addValueChangeListener: gm.addListener,
  GM_removeValueChangeListener: gm.removeListener,
  GM_info: {
    script: {
      name: '115Master',
      version: '2.4.0',
    },
  },
  GM_openInTab: undefined,
}))

vi.mock('virtual:player-core-metadata', () => ({
  playerCoreMetadata: [],
}))

vi.mock('@/components/FileBroswer/useFileBrowserDialog', () => ({
  useFileBrowserDialog: () => ({ pick: pickerMock.pick }),
}))

const apps: ReturnType<typeof createApp>[] = []
const dialogMethods = (['showModal', 'close'] as const).map(name => ({
  name,
  descriptor: Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, name),
}))

function stubDialogMethods() {
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true
  }
  HTMLDialogElement.prototype.close = function () {
    this.open = false
    this.dispatchEvent(new Event('close'))
  }
}

function stubViewport(desktop: boolean) {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: desktop && query.includes('min-width'),
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }))
}

function mountMagnetPrefs(options: { section?: PreferenceSection | null } = {}) {
  const root = document.createElement('div')
  document.body.append(root)
  const service = createLocalizedModalService()
  const toast = createToastService()
  const section = ref<PreferenceSection | null>(options.section ?? ['magnet'])
  const app = createApp({
    setup() {
      provideToastService(toast)
      return () => h(PopupHost, null, {
        default: () => h(ModalHost, { service }, {
          default: () => h(MagnetPreferences, {
            section: section.value,
            onNavigate: (next: PreferenceSection) => {
              section.value = next
            },
          }),
        }),
      })
    },
  })
  app.mount(root)
  apps.push(app)
  return { root, section, toast }
}

function folderTrigger(root: HTMLElement) {
  return getByRole(root, 'button', { name: /一键下载保存到/ }) as HTMLButtonElement
}

function blockedSummary(root: HTMLElement) {
  return root.querySelector<HTMLElement>('[data-pref-magnet-blocked-count]')!.textContent?.trim()
}

async function submitHost(root: HTMLElement, value: string) {
  const input = getByLabelText(root, '添加已停用网站') as HTMLInputElement
  fireEvent.input(input, { target: { value } })
  await nextTick()
  getByRole(root, 'button', { name: '添加' }).click()
  await nextTick()
  return input
}

describe('magnet preferences', () => {
  beforeEach(() => {
    gm.reset()
    pickerMock.pick.mockReset()
    stubViewport(true)
  })

  afterEach(() => {
    apps.splice(0).forEach(app => app.unmount())
    document.body.replaceChildren()
    resetPreferencesDialog()
    for (const { name, descriptor } of dialogMethods) {
      if (descriptor)
        Object.defineProperty(HTMLDialogElement.prototype, name, descriptor)
      else
        Reflect.deleteProperty(HTMLDialogElement.prototype, name)
    }
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('renders one four-row card with no help buttons or legacy group headings, and disables folder picker when logged out', async () => {
    vi.spyOn(drive115.user, 'getUserAq').mockResolvedValue({ state: false, data: {} } as never)
    const { root } = mountMagnetPrefs()

    await vi.waitFor(() => {
      expect(folderTrigger(root).textContent).toContain('请先登录 115')
    })

    expect(folderTrigger(root).disabled).toBe(true)
    expect(queryByRole(root, 'button', { name: '恢复默认' })).toBeNull()
    expect(getByRole(root, 'switch', { name: '磁力、ed2k 链接直接存到 115' })).toBeTruthy()
    expect(getByRole(root, 'switch', { name: '识别正文里的哈希值' })).toBeTruthy()
    expect(getByRole(root, 'button', { name: /停用的网站/ }).textContent).toContain('未设置')
    expect(queryByRole(root, 'button', { name: /帮助/ })).toBeNull()
    expect(root.textContent).not.toContain('站外检测')
    expect(root.textContent).not.toContain('一键下载目录')
    expect(root.textContent).not.toContain('已停用网站')
    expect(root.querySelectorAll('.ui-field-group')).toHaveLength(1)
  })

  it('toggles switches, disables bare-hash while preserving its value, and saves/resets the quick folder through the shared file browser', async () => {
    vi.spyOn(drive115.user, 'getUserAq').mockResolvedValue({ state: true, data: { uid: 4242 } } as never)
    vi.spyOn(drive115.file, 'getFiles').mockResolvedValue({
      state: true,
      path: [{ cid: '0', name: '全部文件' }, { cid: '999', name: '影音收藏' }],
      data: [],
    } as never)
    pickerMock.pick.mockResolvedValue({ cid: '999', name: '影音收藏' })

    const { root } = mountMagnetPrefs()
    await vi.waitFor(() => {
      expect(folderTrigger(root).textContent).toContain('云下载目录')
    })

    expect(folderTrigger(root).disabled).toBe(false)
    expect(queryByRole(root, 'button', { name: '恢复默认' })).toBeNull()

    // 选择保存位置 -> 打开通用文件浏览器并写入按 uid 隔离的目录
    folderTrigger(root).click()
    await vi.waitFor(() => {
      expect(folderTrigger(root).textContent).toContain('影音收藏')
    })
    expect(pickerMock.pick).toHaveBeenCalledWith({ intent: 'save', initialCid: '0' })
    expect(readMagnetSettings().quickFolderByUid).toEqual({ 4242: '999' })
    expect(getByRole(root, 'button', { name: '恢复默认' })).toBeTruthy()

    // 取消选择不改状态
    pickerMock.pick.mockResolvedValueOnce(false)
    folderTrigger(root).click()
    await vi.waitFor(() => {
      expect(pickerMock.pick).toHaveBeenCalledTimes(2)
    })
    await nextTick()
    expect(folderTrigger(root).textContent).toContain('影音收藏')
    expect(readMagnetSettings().quickFolderByUid).toEqual({ 4242: '999' })

    // 恢复默认
    getByRole(root, 'button', { name: '恢复默认' }).click()
    await vi.waitFor(() => {
      expect(folderTrigger(root).textContent).toContain('云下载目录')
    })
    expect(pickerMock.pick).toHaveBeenCalledTimes(2)
    expect(readMagnetSettings().quickFolderByUid).toEqual({})
    expect(queryByRole(root, 'button', { name: '恢复默认' })).toBeNull()

    /** 两个开关 */
    const bareToggle = root.querySelector<HTMLInputElement>('#pref-magnet-bare-hash')!
    const mainToggle = root.querySelector<HTMLInputElement>('#pref-magnet-enabled')!
    expect(mainToggle.checked).toBe(true)
    expect(bareToggle.checked).toBe(true)

    await fireEvent.click(bareToggle)
    await nextTick()
    expect(readMagnetSettings().detectBareHash).toBe(false)

    await fireEvent.click(mainToggle)
    await nextTick()
    expect(readMagnetSettings().enabled).toBe(false)
    expect(bareToggle.disabled).toBe(true)
    expect(bareToggle.checked).toBe(false)
    expect(readMagnetSettings().detectBareHash).toBe(false)

    await fireEvent.click(mainToggle)
    await nextTick()
    expect(readMagnetSettings().enabled).toBe(true)
    expect(bareToggle.disabled).toBe(false)
    expect(bareToggle.checked).toBe(false)

    await fireEvent.click(bareToggle)
    await nextTick()
    expect(readMagnetSettings().detectBareHash).toBe(true)
  })

  it('keeps login-changed warning and folder update error handling', async () => {
    const getUserAq = vi.spyOn(drive115.user, 'getUserAq')
    getUserAq.mockResolvedValueOnce({ state: true, data: { uid: 4242 } } as never)
    vi.spyOn(drive115.file, 'getFiles').mockResolvedValue({ state: true, path: [{ cid: '999', name: '影音收藏' }], data: [] } as never)
    pickerMock.pick.mockResolvedValueOnce({ cid: '999', name: '影音收藏' })

    const { root, toast } = mountMagnetPrefs()
    const warning = vi.spyOn(toast, 'warning')
    const error = vi.spyOn(toast, 'error')
    await vi.waitFor(() => {
      expect(folderTrigger(root).textContent).toContain('云下载目录')
    })

    getUserAq.mockResolvedValueOnce({ state: true, data: { uid: 5555 } } as never)
    folderTrigger(root).click()
    await vi.waitFor(() => {
      expect(warning).toHaveBeenCalledWith('登录账号已改变，请重新选择')
    })
    expect(readMagnetSettings().quickFolderByUid).toEqual({})

    pickerMock.pick.mockRejectedValueOnce(new Error('boom'))
    folderTrigger(root).click()
    await vi.waitFor(() => {
      expect(error).toHaveBeenCalledWith('未能更新一键下载目录')
    })
    expect(readMagnetSettings().quickFolderByUid).toEqual({})
  })

  it('opens the blocked-sites subpage, validates, normalizes, deduplicates and removes hosts, and keeps the main count in sync', async () => {
    vi.spyOn(drive115.user, 'getUserAq').mockResolvedValue({ state: true, data: { uid: 4242 } } as never)
    const { root } = mountMagnetPrefs()
    await vi.waitFor(() => {
      expect(folderTrigger(root).textContent).toContain('云下载目录')
    })

    getByRole(root, 'button', { name: /停用的网站/ }).click()
    await nextTick()

    expect(root.textContent).toContain('停用的网站')
    expect(root.textContent).toContain('这些网站上，115Master 不会运行。')
    expect(root.textContent).toContain('还没有停用的网站')
    expect(getByRole(root, 'button', { name: '返回' })).toBeTruthy()
    expect(queryByRole(root, 'switch', { name: '磁力、ed2k 链接直接存到 115' })).toBeNull()

    const input = getByLabelText(root, '添加已停用网站') as HTMLInputElement
    expect(input.placeholder).toBe('输入域名，如 example.com')
    const addButton = getByRole(root, 'button', { name: '添加' }) as HTMLButtonElement
    expect(addButton.disabled).toBe(true)

    // 非法输入
    await submitHost(root, 'bad host!!')
    expect(getByRole(root, 'alert').textContent).toContain('域名或通配符格式有误')
    expect(input.value).toBe('bad host!!')

    // 归一化：去协议、端口、路径并转小写，添加通配符
    fireEvent.input(input, { target: { value: '' } })
    await submitHost(root, 'https://*.Example.COM:8443/some/path?q=1')
    expect(readMagnetSettings().excludedHosts).toEqual(['*.example.com'])
    expect(input.value).toBe('')
    expect(queryByRole(root, 'alert')).toBeNull()
    expect(root.querySelector('ul[aria-label="已停用网站列表"]')?.textContent).toContain('*.example.com')
    expect(root.querySelector('p.sr-only')?.textContent).toContain('已停用 *.example.com')

    // 重复规则提示但不重复写入
    await submitHost(root, '*.example.com')
    expect(root.textContent).toContain('*.example.com 已在列表中')
    expect(readMagnetSettings().excludedHosts).toEqual(['*.example.com'])

    // 精确域名、IPv4、IPv6
    await submitHost(root, 'Example.ORG/path')
    await submitHost(root, '192.168.1.1')
    await submitHost(root, '[::1]:80')
    expect(readMagnetSettings().excludedHosts).toEqual(['*.example.com', 'example.org', '192.168.1.1', '[::1]'])

    // 提示与帮助折叠保留
    expect(root.textContent).toContain('example.com 只停用这个域名，*.example.com 连同子域名一起停用。')
    expect(root.textContent).toContain('如何禁止脚本在这些网站运行')
    expect(root.textContent).toContain('在脚本管理器排除规则中添加 *://example.com/*：')
    expect(root.textContent).toContain('ScriptCat：脚本列表 → 115Master → 设置 → 用户排除')
    expect(root.textContent).toContain('Tampermonkey：管理面板 → 115Master → 设置 → 用户排除（User excludes）')
    expect(root.textContent).toContain('Violentmonkey：编辑 115Master → 设置 → 自定义排除规则')

    // 移除并播报
    getByRole(root, 'button', { name: '移除 *.example.com' }).click()
    await nextTick()
    expect(readMagnetSettings().excludedHosts).toEqual(['example.org', '192.168.1.1', '[::1]'])
    expect(root.querySelector('p.sr-only')?.textContent).toContain('已恢复 *.example.com')

    // 返回主页面后计数同步
    getByRole(root, 'button', { name: '返回' }).click()
    await nextTick()
    expect(folderTrigger(root)).toBeTruthy()
    expect(blockedSummary(root)).toBe('3 个')

    // 再进入后移除全部 -> 空态出现，返回后显示未设置
    getByRole(root, 'button', { name: /停用的网站/ }).click()
    await nextTick()
    for (const host of ['example.org', '192.168.1.1', '[::1]'])
      getByRole(root, 'button', { name: `移除 ${host}` }).click()
    await nextTick()
    expect(readMagnetSettings().excludedHosts).toEqual([])
    expect(root.textContent).toContain('还没有停用的网站')
    expect(root.querySelector('ul[aria-label="已停用网站列表"]')).toBeNull()

    getByRole(root, 'button', { name: '返回' }).click()
    await nextTick()
    expect(blockedSummary(root)).toBe('未设置')
  })

  it('hides the local subpage header on narrow screens', async () => {
    stubViewport(false)
    vi.spyOn(drive115.user, 'getUserAq').mockResolvedValue({ state: true, data: { uid: 4242 } } as never)
    const { root } = mountMagnetPrefs({ section: ['magnet', 'blocked'] })

    await vi.waitFor(() => {
      expect(root.textContent).toContain('这些网站上，115Master 不会运行。')
    })
    expect(queryByRole(root, 'button', { name: '返回' })).toBeNull()
    expect(root.querySelector('h2')).toBeNull()
  })

  it('closes the blocked subpage when another sidebar section is selected', async () => {
    vi.spyOn(drive115.user, 'getUserAq').mockResolvedValue({ state: true, data: { uid: 4242 } } as never)
    const root = document.createElement('div')
    document.body.append(root)
    const service = createLocalizedModalService()
    const toast = createToastService()
    const section = ref<PreferenceSection | null>(['magnet', 'blocked'])
    const app = createApp({
      setup() {
        provideToastService(toast)
        return () => h(PopupHost, null, {
          default: () => h(ModalHost, { service }, {
            default: () => h(PreferencesContent, {
              'section': section.value,
              'onUpdate:section': (next: PreferenceSection) => {
                section.value = next
              },
            }),
          }),
        })
      },
    })
    app.mount(root)
    apps.push(app)

    await vi.waitFor(() => {
      expect(root.querySelector('[data-pref-magnet-blocked]')).not.toBeNull()
    })
    const nav = root.querySelector<HTMLElement>('nav[aria-label="偏好设置分类"]')!
    getByRole(nav, 'button', { name: '磁力下载' }).click()
    await nextTick()
    expect(section.value).toEqual(['magnet'])
    expect(root.querySelector('[data-pref-magnet-blocked]')).toBeNull()
    expect(folderTrigger(root)).toBeTruthy()

    getByRole(root, 'button', { name: /停用的网站/ }).click()
    await nextTick()
    expect(root.querySelector('[data-pref-magnet-blocked]')).not.toBeNull()
    getByRole(nav, 'button', { name: '浏览' }).click()
    await nextTick()
    expect(section.value).toEqual(['display'])
    expect(root.querySelector('[data-pref-magnet-blocked]')).toBeNull()
  })

  it('takes over the desktop content header on the blocked subpage and hides the default close button', async () => {
    stubDialogMethods()
    vi.spyOn(drive115.user, 'getUserAq').mockResolvedValue({ state: true, data: { uid: 4242 } } as never)
    const root = document.createElement('div')
    document.body.append(root)
    const service = createLocalizedModalService()
    const app = createApp({
      setup() {
        return () => h(PopupHost, null, {
          default: () => h(ModalHost, { service }, { default: () => h(PreferencesDialog) }),
        })
      },
    })
    usePreferencesDialog()(['magnet'])
    app.mount(root)
    apps.push(app)

    const dialog = await findByRole(root, 'dialog', { name: '偏好设置' })
    await vi.waitFor(() => {
      expect(folderTrigger(dialog).textContent).toContain('云下载目录')
    })
    expect(queryByRole(dialog, 'button', { name: '关闭偏好设置' })).not.toBeNull()

    getByRole(dialog, 'button', { name: /停用的网站/ }).click()
    await nextTick()
    expect(dialog.querySelector('[data-pref-magnet-blocked]')).not.toBeNull()
    expect(queryByRole(dialog, 'button', { name: '关闭偏好设置' })).toBeNull()
    expect(dialog.querySelectorAll('header')).toHaveLength(1)
    expect(dialog.querySelector('[data-pref-magnet-blocked-header]')).not.toBeNull()
    expect(getByRole(dialog, 'button', { name: '返回' })).toBeTruthy()

    getByRole(dialog, 'button', { name: '返回' }).click()
    await nextTick()
    expect(dialog.querySelector('[data-pref-magnet-blocked]')).toBeNull()
    expect(queryByRole(dialog, 'button', { name: '关闭偏好设置' })).not.toBeNull()
    expect(folderTrigger(dialog)).toBeTruthy()

    getByRole(dialog, 'button', { name: /停用的网站/ }).click()
    await nextTick()
    const nav = dialog.querySelector<HTMLElement>('nav[aria-label="偏好设置分类"]')!
    getByRole(nav, 'button', { name: '浏览' }).click()
    await nextTick()
    expect(dialog.querySelector('[data-pref-magnet-blocked]')).toBeNull()
    expect(queryByRole(dialog, 'button', { name: '关闭偏好设置' })).not.toBeNull()
  })

  it('uses the mobile NavigationStack page for the blocked subpage', async () => {
    stubViewport(false)
    stubDialogMethods()
    vi.spyOn(drive115.user, 'getUserAq').mockResolvedValue({ state: true, data: { uid: 4242 } } as never)
    const root = document.createElement('div')
    document.body.append(root)
    const service = createLocalizedModalService()
    const app = createApp({
      setup() {
        return () => h(PopupHost, null, {
          default: () => h(ModalHost, { service }, { default: () => h(PreferencesDialog) }),
        })
      },
    })
    usePreferencesDialog()(['magnet'])
    app.mount(root)
    apps.push(app)

    const dialog = await findByRole(root, 'dialog', { name: '磁力下载' })
    await vi.waitFor(() => {
      expect(folderTrigger(dialog).textContent).toContain('云下载目录')
    })

    getByRole(dialog, 'button', { name: /停用的网站/ }).click()
    await vi.waitFor(() => {
      expect(root.querySelector('[data-ui-navigation-stack] h2')?.textContent).toBe('停用的网站')
    })
    expect(root.querySelector('[data-pref-magnet-blocked]')).not.toBeNull()
    expect(queryByRole(root, 'button', { name: '返回' })).toBeNull()

    getByRole(root, 'button', { name: '返回磁力下载' }).click()
    await vi.waitFor(() => {
      expect(root.querySelector('[data-ui-navigation-stack] h2')?.textContent).toBe('磁力下载')
    })
    expect(root.querySelector('[data-pref-magnet-blocked]')).toBeNull()
    expect(folderTrigger(root)).toBeTruthy()
  })
})
