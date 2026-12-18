// @vitest-environment jsdom

import { getByRole } from '@testing-library/dom'
import { expect, it, vi } from 'vitest'
import { h } from 'vue'
import { showLogin } from '@/app/login'
import { router } from '@/app/router'
import { resetPreferencesDialog, usePreferencesDialogState } from '@/components/Preferences/dialog'
import { ToastContainer } from '@/components/Toast'
import { buildSpaceOfflineUrl } from '@/pages/magnet/protocol'
import { mount, setupDriveLayoutHooks } from './driveLayoutHarness'

const api = vi.hoisted(() => ({
  getFileInfo: vi.fn(),
  getShortcuts: vi.fn(),
  getLabels: vi.fn(),
  addLabels: vi.fn(),
  getRbList: vi.fn(),
  getFilesIndexInfo: vi.fn(),
  topFiles: vi.fn(),
  starFiles: vi.fn(),
  scoreFiles: vi.fn(),
  getFilesWithFallback: vi.fn(),
  getFiles: vi.fn(),
  account: vi.fn(),
  addFolder: vi.fn(),
  batchRenameFiles: vi.fn(),
  moveFiles: vi.fn(),
  getFilesMoveProgress: vi.fn(),
  getMoveTargets: vi.fn(),
  deleteFiles: vi.fn(),
  searchFiles: vi.fn(),
  getOfflineDownloadPath: vi.fn(),
  getOfflineGetQuotaPackageInfo: vi.fn(),
  getUserAq: vi.fn(),
}))

vi.mock('@/utils/drive115Instance', () => ({
  drive115: {
    file: api,
    tag: { getLabels: api.getLabels, addLabels: api.addLabels },
    upload: { account: api.account },
    user: { getUserAq: api.getUserAq },
    offline: {
      getOfflineDownloadPath: api.getOfflineDownloadPath,
      getOfflineGetQuotaPackageInfo: api.getOfflineGetQuotaPackageInfo,
    },
  },
}))

const databases = vi.hoisted(() => new Map<string, Map<string, unknown>>())
vi.mock('localforage', async (original) => {
  const source = await original<{ default: typeof import('localforage') }>()
  return {
    default: {
      ...source.default,
      createInstance(options: Parameters<typeof source.default.createInstance>[0]) {
        if (options.name !== '115master-uploads' && options.name !== '115master-upload-sources')
          return source.default.createInstance(options)
        const values = new Map<string, unknown>()
        databases.set(options.name, values)
        return {
          getItem: async (key: string) => structuredClone(values.get(key) ?? null),
          setItem: async (key: string, value: unknown) => {
            values.set(key, structuredClone(value))
            return value
          },
          removeItem: async (key: string) => {
            values.delete(key)
          },
        }
      },
    },
  }
})

vi.mock('@/utils/actressFaceDB', () => ({
  actressFaceDB: { init: vi.fn(), findActress: vi.fn() },
}))

vi.mock('$', async original => ({
  ...await original<typeof import('$')>(),
  GM_getValue: vi.fn(),
  GM_setValue: vi.fn(),
}))

vi.mock('assjs', () => ({ default: vi.fn() }))

setupDriveLayoutHooks(api, databases)

const MAGNET = 'magnet:?dn=Sample+Movie&xt=urn:btih:0123456789abcdef0123456789abcdef01234567&tr=udp%3A%2F%2Ftracker.example%3A6969%2Fannounce'

it('consumes offline_url after drive load, strips query params, shows migration toast, and links to offline preferences', async () => {
  resetPreferencesDialog()
  api.getOfflineDownloadPath.mockResolvedValue({ state: true, data: [{ file_id: '0', file_name: '云下载' }] })
  api.getOfflineGetQuotaPackageInfo.mockResolvedValue({ state: true, surplus: 10, count: 20 })

  const target = buildSpaceOfflineUrl(MAGNET, { migrated: true })
  const hashPath = target.slice(target.indexOf('#') + 1)

  await mount(hashPath, h(ToastContainer))

  await vi.waitFor(() => {
    const dialog = document.querySelector<HTMLDialogElement>('dialog[open]')
    expect(dialog).not.toBeNull()
    const textarea = dialog?.querySelector<HTMLTextAreaElement>('textarea')
    expect(textarea?.value).toBe(MAGNET)
  })

  expect(router.currentRoute.value.query.offline_url).toBeUndefined()
  expect(router.currentRoute.value.query.magnet_migrated).toBeUndefined()
  expect(document.body.textContent).toContain('已为你保留磁力链接接管')

  const dialog = document.querySelector<HTMLDialogElement>('dialog[open]')!
  getByRole(dialog, 'button', { name: '磁力接管设置' }).click()

  await vi.waitFor(() => {
    const prefState = usePreferencesDialogState()
    expect(prefState.visible.value).toBe(true)
    expect(prefState.section.value).toEqual(['offline'])
  })
})

it('preserves offline_url across showLogin redirect when unauthenticated so post-login redirect does not lose the link', async () => {
  api.getUserAq.mockResolvedValue({ state: false })
  api.getOfflineDownloadPath.mockResolvedValue({ state: true, data: [{ file_id: '0', file_name: '云下载' }] })
  api.getOfflineGetQuotaPackageInfo.mockResolvedValue({ state: true, surplus: 10, count: 20 })
  api.getFilesWithFallback.mockImplementationOnce(async () => {
    void showLogin('登录状态已失效，请重新登录')
    throw new Error('登录状态已失效')
  })

  const target = buildSpaceOfflineUrl(MAGNET, { migrated: true })
  const hashPath = target.slice(target.indexOf('#') + 1)

  await mount(hashPath, h(ToastContainer), null)

  await vi.waitFor(() => {
    expect(router.currentRoute.value.name).toBe('login')
  })

  const redirect = String(router.currentRoute.value.query.redirect ?? '')
  expect(redirect).toContain('offline_url=')
  const redirectParams = new URLSearchParams(redirect.split('?')[1]!)
  expect(redirectParams.get('offline_url')).toBe(MAGNET)
  expect(redirectParams.get('magnet_migrated')).toBe('1')
  expect(document.querySelector('dialog[open] textarea')).toBeNull()
})
