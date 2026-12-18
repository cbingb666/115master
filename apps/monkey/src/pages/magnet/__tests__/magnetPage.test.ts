// @vitest-environment jsdom

import { getByRole } from '@testing-library/dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { userSettings } from '@/utils/userSettings'
import { buildMagnetProbeUri, MAGNET_MIGRATED_QUERY_KEY, magnetPage } from '../index'

const SAMPLE_MAGNET = 'magnet:?dn=Example+Title&xt=urn:btih:0123456789abcdef0123456789abcdef01234567&tr=udp%3A%2F%2Ftracker.example%3A6969%2Fannounce'

beforeEach(() => {
  localStorage.clear()
  document.head.replaceChildren()
  document.body.replaceChildren()
  userSettings.value.magnetProtocolMode = 'unset'
})

afterEach(() => {
  document.head.replaceChildren()
  document.body.replaceChildren()
  localStorage.clear()
  vi.restoreAllMocks()
})

describe('magnetPage relay lifecycle', () => {
  it('handles harmless probe requests before disabled guard without redirecting or mutating settings', () => {
    userSettings.value.magnetProtocolMode = 'disabled'
    const probeId = '12345678-1234-4123-8123-123456789abc'
    const respondProbe = vi.fn()
    const closeWindow = vi.fn()
    const replaceLocation = vi.fn()

    const outcome = magnetPage({
      href: `https://115.com/web/lixian/master/magnet/?url=${encodeURIComponent(buildMagnetProbeUri(probeId))}`,
      respondProbe,
      closeWindow,
      replaceLocation,
    })

    expect(outcome).toEqual({ kind: 'probe', probeId })
    expect(respondProbe).toHaveBeenCalledExactlyOnceWith(probeId)
    expect(closeWindow).toHaveBeenCalledOnce()
    expect(replaceLocation).not.toHaveBeenCalled()
    expect(userSettings.value.magnetProtocolMode).toBe('disabled')
    expect(document.body.textContent).toContain('磁力链接检测通过')
  })

  it('rejects empty or invalid links without forwarding to Space', () => {
    const replaceLocation = vi.fn()

    const outcome = magnetPage({
      href: 'https://115.com/web/lixian/master/magnet/?url=javascript%3Aalert(1)',
      replaceLocation,
    })

    expect(outcome).toEqual({ kind: 'invalid' })
    expect(replaceLocation).not.toHaveBeenCalled()
    expect(document.body.textContent).toContain('未检测到有效的磁力或下载链接')
  })

  it('lazily migrates unset legacy users to enabled and encodes full magnet links via location.replace', () => {
    const replaceLocation = vi.fn()

    const outcome = magnetPage({
      href: `https://115.com/web/lixian/master/magnet/?url=${encodeURIComponent(SAMPLE_MAGNET)}`,
      replaceLocation,
    })

    expect(userSettings.value.magnetProtocolMode).toBe('enabled')
    expect(outcome.kind).toBe('redirected')
    if (outcome.kind !== 'redirected')
      throw new Error('expected redirected outcome')

    expect(outcome.migrated).toBe(true)
    expect(replaceLocation).toHaveBeenCalledExactlyOnceWith(outcome.targetUrl)

    const params = new URLSearchParams(outcome.targetUrl.split('?')[1]!)
    expect(params.get('offline_url')).toBe(SAMPLE_MAGNET)
    expect(params.get(MAGNET_MIGRATED_QUERY_KEY)).toBe('1')
  })

  it('redirects enabled users without setting the one-time migration flag', () => {
    userSettings.value.magnetProtocolMode = 'enabled'
    const replaceLocation = vi.fn()

    const outcome = magnetPage({
      href: `https://115.com/web/lixian/master/magnet/?url=${encodeURIComponent(SAMPLE_MAGNET)}`,
      replaceLocation,
    })

    expect(outcome.kind).toBe('redirected')
    if (outcome.kind !== 'redirected')
      throw new Error('expected redirected outcome')

    expect(outcome.migrated).toBe(false)
    const params = new URLSearchParams(outcome.targetUrl.split('?')[1]!)
    expect(params.get('offline_url')).toBe(SAMPLE_MAGNET)
    expect(params.has(MAGNET_MIGRATED_QUERY_KEY)).toBe(false)
  })

  it('blocks auto-redirect when disabled and provides all four recovery actions', async () => {
    userSettings.value.magnetProtocolMode = 'disabled'
    const replaceLocation = vi.fn()
    const copyText = vi.fn(async () => {})
    const unregister = vi.fn(() => ({ status: 'unsupported' as const }))
    const register = vi.fn(() => ({ status: 'ok' as const }))

    const outcome = magnetPage({
      href: `https://115.com/web/lixian/master/magnet/?url=${encodeURIComponent(SAMPLE_MAGNET)}`,
      replaceLocation,
      copyText,
      unregister,
      register,
      environment: {
        browser: 'firefox',
        os: 'macos',
        canRegister: true,
        canUnregister: false,
        isSecureOrigin: true,
        isTopWindow: true,
      },
    })

    expect(outcome).toEqual({ kind: 'disabled', magnet: SAMPLE_MAGNET })
    expect(replaceLocation).not.toHaveBeenCalled()
    expect(document.body.textContent).toContain('已关闭 115Master 磁力链接接管')
    expect(document.body.textContent).toContain(SAMPLE_MAGNET)

    // 1. 复制磁力链接
    getByRole(document.body, 'button', { name: '复制磁力链接' }).click()
    await vi.waitFor(() => expect(copyText).toHaveBeenCalledExactlyOnceWith(SAMPLE_MAGNET))
    expect(document.body.textContent).toContain('已复制磁力链接')

    // 2. 解除浏览器接管（Firefox 展开 about:preferences#general 手动指引）
    getByRole(document.body, 'button', { name: '解除浏览器接管' }).click()
    expect(unregister).toHaveBeenCalledOnce()
    expect(document.body.textContent).toContain('about:preferences#general')

    // 3. 仅本次用 115 离线下载（不改变 disabled 状态）
    getByRole(document.body, 'button', { name: '仅本次用 115 离线下载' }).click()
    expect(userSettings.value.magnetProtocolMode).toBe('disabled')
    expect(replaceLocation).toHaveBeenCalledTimes(1)
    expect(new URLSearchParams(replaceLocation.mock.calls[0]![0].split('?')[1]!).get('offline_url')).toBe(SAMPLE_MAGNET)

    // 4. 重新开启此功能（切回 enabled 并注册协议）
    getByRole(document.body, 'button', { name: '重新开启此功能' }).click()
    expect(userSettings.value.magnetProtocolMode).toBe('enabled')
    expect(register).toHaveBeenCalledOnce()
    expect(replaceLocation).toHaveBeenCalledTimes(2)
  })
})
