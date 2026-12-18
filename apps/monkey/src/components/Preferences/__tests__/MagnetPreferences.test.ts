// @vitest-environment jsdom

import type { MagnetProbeResult, MagnetProbeSession } from '@/pages/magnet/probe'
import type { MagnetEnvironment, ProtocolActionResult } from '@/pages/magnet/protocol'
import { PopupHost } from '@115master/ui'
import { getByRole, queryByRole } from '@testing-library/dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, nextTick } from 'vue'
import { userSettings } from '@/utils/userSettings'

const mocks = vi.hoisted(() => ({
  env: {
    browser: 'chrome',
    os: 'windows',
    canRegister: true,
    canUnregister: true,
    isSecureOrigin: true,
    isTopWindow: true,
  } as MagnetEnvironment,
  register: vi.fn<() => ProtocolActionResult>(() => ({ status: 'ok' })),
  unregister: vi.fn<() => ProtocolActionResult>(() => ({ status: 'ok' })),
  startProbe: vi.fn<() => MagnetProbeSession>(),
}))

vi.mock('@/pages/magnet/protocol', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/pages/magnet/protocol')>()
  return {
    ...actual,
    detectMagnetEnvironment: () => mocks.env,
    registerMagnetProtocol: () => mocks.register(),
    unregisterMagnetProtocol: () => mocks.unregister(),
  }
})

vi.mock('@/pages/magnet/probe', () => ({
  startMagnetProbe: () => mocks.startProbe(),
}))

const { default: MagnetPreferences } = await import('../MagnetPreferences')

const apps: ReturnType<typeof createApp>[] = []

function mountPanel() {
  const root = document.createElement('div')
  document.body.append(root)
  const app = createApp({
    render: () => h(PopupHost, null, { default: () => h(MagnetPreferences) }),
  })
  app.mount(root)
  apps.push(app)
  return root
}

function createDeferredProbe(probeId = '12345678-1234-4123-8123-123456789abc') {
  let resolve!: (value: MagnetProbeResult | null) => void
  const promise = new Promise<MagnetProbeResult | null>((r) => {
    resolve = r
  })
  const cancel = vi.fn(() => resolve(null))
  const session: MagnetProbeSession = { probeId, promise, cancel }
  return { session, resolve, cancel }
}

function toggleSwitch(root: HTMLElement, checked: boolean) {
  const input = root.querySelector<HTMLInputElement>('input[type="checkbox"]#pref-magnet-protocol')!
  input.checked = checked
  input.dispatchEvent(new Event('change', { bubbles: true }))
}

function stubMatchMedia(desktop = true) {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: desktop && query.includes('min-width'),
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }))
}

beforeEach(() => {
  localStorage.clear()
  stubMatchMedia(true)
  userSettings.value.magnetProtocolMode = 'unset'
  mocks.env = {
    browser: 'chrome',
    os: 'windows',
    canRegister: true,
    canUnregister: true,
    isSecureOrigin: true,
    isTopWindow: true,
  }
  mocks.register.mockReset().mockReturnValue({ status: 'ok' })
  mocks.unregister.mockReset().mockReturnValue({ status: 'ok' })
  mocks.startProbe.mockReset()
})

afterEach(() => {
  apps.splice(0).forEach(app => app.unmount())
  document.body.replaceChildren()
  localStorage.clear()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('magnet preferences', () => {
  it('enables with user gesture, runs self-test to active/hijacked/blocked, and unregisters on disable', async () => {
    const root = mountPanel()
    const toggle = root.querySelector<HTMLInputElement>('#pref-magnet-protocol')!
    expect(toggle.checked).toBe(false)
    expect(getByRole<HTMLButtonElement>(root, 'button', { name: '测试是否生效' }).disabled).toBe(true)

    toggleSwitch(root, true)
    await nextTick()
    expect(mocks.register).toHaveBeenCalledOnce()
    expect(userSettings.value.magnetProtocolMode).toBe('enabled')
    expect(root.textContent).toContain('请在地址栏右侧点击「允许」')
    expect(getByRole<HTMLButtonElement>(root, 'button', { name: '测试是否生效' }).disabled).toBe(false)

    const probe1 = createDeferredProbe()
    mocks.startProbe.mockReturnValueOnce(probe1.session)
    getByRole(root, 'button', { name: '测试是否生效' }).click()
    await nextTick()
    expect(root.textContent).toContain('检测中…')
    probe1.resolve({ kind: 'active', checkedAt: Date.now() })
    await vi.waitFor(() => expect(root.textContent).toContain('检测通过'))

    const probe2 = createDeferredProbe()
    mocks.startProbe.mockReturnValueOnce(probe2.session)
    getByRole(root, 'button', { name: '测试是否生效' }).click()
    probe2.resolve({ kind: 'hijacked', checkedAt: Date.now() })
    await vi.waitFor(() => expect(root.textContent).toContain('疑似被其他软件接管'))
    expect(root.textContent).toContain('chrome://settings/handlers')
    expect(root.textContent).toContain('发送到 115 离线')

    const probe3 = createDeferredProbe()
    mocks.startProbe.mockReturnValueOnce(probe3.session)
    getByRole(root, 'button', { name: '测试是否生效' }).click()
    probe3.resolve({ kind: 'blocked', checkedAt: Date.now() })
    await vi.waitFor(() => expect(root.textContent).toContain('未生效或被拦截'))
    expect(root.textContent).toContain('下载器扩展拦截')

    toggleSwitch(root, false)
    await nextTick()
    expect(mocks.unregister).toHaveBeenCalledOnce()
    expect(userSettings.value.magnetProtocolMode).toBe('disabled')
    expect(root.textContent).toContain('已关闭并请求浏览器取消 115.com 的磁力接管')
  })

  it('auto-expands manual removal guide when disabling on Firefox (unsupported unregister)', async () => {
    mocks.env = {
      browser: 'firefox',
      os: 'linux',
      canRegister: true,
      canUnregister: false,
      isSecureOrigin: true,
      isTopWindow: true,
    }
    mocks.unregister.mockReturnValue({ status: 'unsupported' })
    userSettings.value.magnetProtocolMode = 'enabled'

    const root = mountPanel()
    toggleSwitch(root, false)
    await nextTick()

    expect(userSettings.value.magnetProtocolMode).toBe('disabled')
    expect(root.textContent).toContain('Firefox 不支持网页自动取消接管')
    expect(root.textContent).toContain('about:preferences#general')
  })

  it('disables the protocol switch on Safari and displays coexistence bookmarklet immediately', async () => {
    mocks.env = {
      browser: 'safari',
      os: 'macos',
      canRegister: false,
      canUnregister: false,
      isSecureOrigin: true,
      isTopWindow: true,
    }

    const root = mountPanel()
    const toggle = root.querySelector<HTMLInputElement>('#pref-magnet-protocol')!
    expect(toggle.disabled).toBe(true)
    expect(queryByRole(root, 'button', { name: '测试是否生效' })).toBeNull()
    expect(root.textContent).toContain('Safari 未实现网页协议接管接口')

    const bookmarklet = getByRole<HTMLAnchorElement>(root, 'link', { name: '发送到 115 离线' })
    expect(bookmarklet.getAttribute('href')?.startsWith('javascript:')).toBe(true)

    const click = new MouseEvent('click', { bubbles: true, cancelable: true })
    expect(bookmarklet.dispatchEvent(click)).toBe(false)
    await nextTick()
    expect(root.textContent).toContain('拖到浏览器书签栏')
  })

  it('switches browser/OS troubleshooting guides and copies internal settings URLs', async () => {
    const writeText = vi.fn(async () => {})
    vi.stubGlobal('navigator', { clipboard: { writeText } })
    const root = mountPanel()

    getByRole(root, 'button', { name: '展开指引' }).click()
    await nextTick()

    getByRole(root, 'button', { name: 'Edge' }).click()
    await nextTick()
    expect(root.textContent).toContain('edge://settings/content/handlers')

    getByRole(root, 'button', { name: '复制地址' }).click()
    await vi.waitFor(() => expect(writeText).toHaveBeenCalledExactlyOnceWith('edge://settings/content/handlers'))
    await vi.waitFor(() => expect(root.textContent).toContain('已复制'))

    getByRole(root, 'button', { name: 'macOS' }).click()
    await nextTick()
    expect(root.textContent).toContain('Launch Services')
  })

  it('cancels an in-flight probe cleanly on unmount', async () => {
    userSettings.value.magnetProtocolMode = 'enabled'
    const probe = createDeferredProbe()
    mocks.startProbe.mockReturnValueOnce(probe.session)

    const root = mountPanel()
    getByRole(root, 'button', { name: '测试是否生效' }).click()
    await nextTick()

    apps.splice(0).forEach(app => app.unmount())
    expect(probe.cancel).toHaveBeenCalledOnce()
  })
})
