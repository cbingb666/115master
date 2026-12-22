// @vitest-environment jsdom

import { createToastService, ModalHost, PopupHost, provideToastService } from '@115master/ui'
import { fireEvent, getByLabelText, getByRole, queryByRole } from '@testing-library/dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, nextTick } from 'vue'
import { createLocalizedModalService } from '@/app/modal'
import { readMagnetSettings } from '@/magnet/settings'
import { drive115 } from '@/utils/drive115Instance'
import MagnetPreferences from '../MagnetPreferences'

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
}))

vi.mock('@/components/FileBroswer/useFileBrowserDialog', () => ({
  useFileBrowserDialog: () => ({ pick: pickerMock.pick }),
}))

const apps: ReturnType<typeof createApp>[] = []

function mountMagnetPrefs() {
  const root = document.createElement('div')
  document.body.append(root)
  const service = createLocalizedModalService()
  const toast = createToastService()
  const app = createApp({
    setup() {
      provideToastService(toast)
      return () => h(PopupHost, null, {
        default: () => h(ModalHost, { service }, {
          default: () => h(MagnetPreferences),
        }),
      })
    },
  })
  app.mount(root)
  apps.push(app)
  return root
}

describe('magnet preferences', () => {
  beforeEach(() => {
    gm.reset()
    pickerMock.pick.mockReset()
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query.includes('min-width'),
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }))
  })

  afterEach(() => {
    apps.splice(0).forEach(app => app.unmount())
    document.body.replaceChildren()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('shows login hint and disables folder picker when not logged in', async () => {
    vi.spyOn(drive115.user, 'getUserAq').mockResolvedValue({ state: false, data: {} } as never)
    const root = mountMagnetPrefs()

    await vi.waitFor(() => {
      expect(root.textContent).toContain('请先登录 115')
    })

    const chooseBtn = getByRole(root, 'button', { name: '选择目录' }) as HTMLButtonElement
    expect(chooseBtn.disabled).toBe(true)
    expect(queryByRole(root, 'button', { name: '恢复默认' })).toBeNull()
  })

  it('toggles global enabled & bare-hash switches, manages excluded hosts, and saves per-uid folder to GM_setValue', async () => {
    vi.spyOn(drive115.user, 'getUserAq').mockResolvedValue({ state: true, data: { uid: 4242 } } as never)
    vi.spyOn(drive115.file, 'getFiles').mockResolvedValue({
      state: true,
      path: [{ cid: '0', name: '全部文件' }, { cid: '999', name: '影音收藏' }],
      data: [],
    } as never)
    pickerMock.pick.mockResolvedValue({ cid: '999', name: '影音收藏' })

    const root = mountMagnetPrefs()
    await vi.waitFor(() => {
      expect(root.textContent).toContain('跟随当前账号的云下载目录')
    })

    // 选择自定义一键下载目录 -> 写入 GM_setValue（按 uid 隔离）
    getByRole(root, 'button', { name: '选择目录' }).click()
    await vi.waitFor(() => {
      expect(root.textContent).toContain('影音收藏')
    })
    expect(readMagnetSettings().quickFolderByUid).toEqual({ 4242: '999' })

    // 恢复默认
    getByRole(root, 'button', { name: '恢复默认' }).click()
    await vi.waitFor(() => {
      expect(root.textContent).toContain('跟随当前账号的云下载目录')
    })
    expect(readMagnetSettings().quickFolderByUid).toEqual({})

    /** 添加非法域名 -> 提示错误 */
    const hostInput = getByLabelText(root, '添加已停用网站') as HTMLInputElement
    await fireEvent.input(hostInput, { target: { value: 'bad host!!' } })
    getByRole(root, 'button', { name: '添加' }).click()
    await nextTick()
    expect(getByRole(root, 'alert').textContent).toContain('合法域名或通配符')

    // 添加精确域名与通配符域名
    await fireEvent.input(hostInput, { target: { value: '*.Example.COM' } })
    getByRole(root, 'button', { name: '添加' }).click()
    await nextTick()
    expect(readMagnetSettings().excludedHosts).toEqual(['*.example.com'])
    expect(root.textContent).toContain('*.example.com')

    // 移除已排除域名
    getByRole(root, 'button', { name: '移除 *.example.com' }).click()
    await nextTick()
    expect(readMagnetSettings().excludedHosts).toEqual([])
    expect(root.textContent).toContain('暂无已停用网站')

    /** 切换裸哈希开关与总开关 */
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

    // 校验精简文案、短 placeholder 与折叠标题
    expect(root.textContent).toContain('点击站外磁力或电驴链接，可用 115 离线下载')
    expect(root.textContent).toContain('识别网页中的哈希值，可能误识别其他文本')
    expect(root.textContent).toContain('如何让脚本在这些网站完全停用')
    expect(hostInput.placeholder).toBe('输入域名或通配符')

    // 折叠指引包含三大脚本管理器说明
    expect(root.textContent).toContain('ScriptCat')
    expect(root.textContent).toContain('Tampermonkey')
    expect(root.textContent).toContain('Violentmonkey')
  })
})
