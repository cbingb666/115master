// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, effectScope, h, nextTick, ref } from 'vue'
import { actressFaceDB } from '@/adapters/movieSource/actress'
import CloudDownloadDestination from '@/components/CloudDownload/CloudDownloadDestination'
import { userSettings } from '@/utils/userSettings'
import { useActressAvatar, useActressAvatars } from '../useActressAvatar'

vi.mock('@/adapters/movieSource/actress', () => ({
  actressFaceDB: {
    init: vi.fn(),
    findActress: vi.fn(),
  },
}))

const portraitA = 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg"><circle r="4"/></svg>'
const portraitB = 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg"><rect width="8" height="8"/></svg>'

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

const apps: ReturnType<typeof createApp>[] = []

beforeEach(() => {
  vi.clearAllMocks()
  localStorage.clear()
  userSettings.value.showDriveActressAvatar = true
  userSettings.value.showOfficialActressAvatar = false
  vi.mocked(actressFaceDB.init).mockResolvedValue()
  vi.mocked(actressFaceDB.findActress).mockResolvedValue(undefined)
})

afterEach(() => {
  apps.splice(0).forEach(app => app.unmount())
  document.body.replaceChildren()
  localStorage.clear()
})

describe('master actress avatar preference gating', () => {
  it('skips lookups when showDriveActressAvatar is off and drops stale pending responses on off or name change', async () => {
    userSettings.value.showDriveActressAvatar = false
    const name = ref<string | undefined>('演员甲')
    const scope = effectScope()
    const avatar = scope.run(() => useActressAvatar(name))!

    await nextTick()
    expect(avatar.value).toBeUndefined()
    expect(actressFaceDB.init).not.toHaveBeenCalled()
    expect(actressFaceDB.findActress).not.toHaveBeenCalled()

    userSettings.value.showOfficialActressAvatar = true
    await nextTick()
    expect(actressFaceDB.findActress).not.toHaveBeenCalled()

    const reqA = deferred<{ url: string, folder: string, filename: string, timestamp: number } | undefined>()
    const reqB = deferred<{ url: string, folder: string, filename: string, timestamp: number } | undefined>()
    vi.mocked(actressFaceDB.findActress)
      .mockReturnValueOnce(reqA.promise)
      .mockReturnValueOnce(reqB.promise)

    userSettings.value.showDriveActressAvatar = true
    await vi.waitFor(() => expect(actressFaceDB.findActress).toHaveBeenCalledWith('演员甲'))

    name.value = '演员乙'
    await vi.waitFor(() => expect(actressFaceDB.findActress).toHaveBeenCalledWith('演员乙'))

    reqB.resolve({ url: portraitB, folder: 'mock', filename: 'b.svg', timestamp: 0 })
    await vi.waitFor(() => expect(avatar.value).toBe(portraitB))

    reqA.resolve({ url: portraitA, folder: 'mock', filename: 'a.svg', timestamp: 0 })
    await Promise.resolve()
    expect(avatar.value).toBe(portraitB)

    const reqC = deferred<{ url: string, folder: string, filename: string, timestamp: number } | undefined>()
    vi.mocked(actressFaceDB.findActress).mockReturnValueOnce(reqC.promise)
    name.value = '演员丙'
    await vi.waitFor(() => expect(actressFaceDB.findActress).toHaveBeenCalledWith('演员丙'))

    userSettings.value.showDriveActressAvatar = false
    expect(avatar.value).toBeUndefined()
    reqC.resolve({ url: portraitA, folder: 'mock', filename: 'c.svg', timestamp: 0 })
    await Promise.resolve()
    expect(avatar.value).toBeUndefined()

    scope.stop()
  })

  it('gates batch shortcut avatars and clears them immediately when disabled', async () => {
    const names = ref(['演员甲', '普通目录'])
    vi.mocked(actressFaceDB.findActress).mockImplementation(async (value: string) => (
      value === '演员甲'
        ? { url: portraitA, folder: 'mock', filename: 'a.svg', timestamp: 0 }
        : undefined
    ))

    const scope = effectScope()
    const avatars = scope.run(() => useActressAvatars(names))!

    await vi.waitFor(() => expect(avatars.value['演员甲']).toBe(portraitA))

    userSettings.value.showDriveActressAvatar = false
    expect(avatars.value['演员甲']).toBeUndefined()

    vi.mocked(actressFaceDB.findActress).mockClear()
    names.value = ['演员甲', '新目录']
    await nextTick()
    expect(actressFaceDB.findActress).not.toHaveBeenCalled()

    scope.stop()
  })

  it('restores default folder thumbnail in CloudDownloadDestination when disabled', async () => {
    vi.mocked(actressFaceDB.findActress).mockResolvedValue({
      url: portraitA,
      folder: 'mock',
      filename: 'a.svg',
      timestamp: 0,
    })

    const root = document.createElement('div')
    document.body.append(root)
    const app = createApp({
      render: () => h(CloudDownloadDestination, {
        path: [{ cid: '0', name: '全部文件' }, { cid: '42', name: '演员甲' }],
        onSelectDirectory: () => {},
      }),
    })
    app.mount(root)
    apps.push(app)

    await vi.waitFor(() => expect(root.querySelector('img')?.getAttribute('src')).toBe(portraitA))

    userSettings.value.showDriveActressAvatar = false
    await vi.waitFor(() => expect(root.querySelector('img')).toBeNull())
    expect(root.querySelector('svg')).not.toBeNull()
  })
})
