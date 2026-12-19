// @vitest-environment jsdom

import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { effectScope, reactive } from 'vue'
import { useTransferPreference } from '../useTransferPreference'

const user = reactive({ state: { data: { uid: 101 } } })
const files = vi.hoisted(() => vi.fn())
vi.mock('@/store/userAq', () => ({ useUserAqStore: () => user }))
vi.mock('@/utils/drive115Instance', () => ({ drive115: { file: { getFilesWithFallback: files } } }))

const root = { cid: '0', name: '全部文件' }
const inbox = { cid: '42', name: '收件箱' }
const first = '115Master_transfer_directory:101'
const second = '115Master_transfer_directory:202'
let scope: ReturnType<typeof effectScope>

beforeEach(() => {
  scope = effectScope()
  user.state.data.uid = 101
  files.mockReset()
  localStorage.clear()
})

afterEach(() => {
  scope.stop()
  vi.restoreAllMocks()
})

it('按账号读写显式偏好，切换后立即清空上个账号的路径，晚到的响应不能覆盖新账号', async () => {
  localStorage.setItem(first, '42')
  let finish!: (value: unknown) => void
  files.mockReturnValueOnce(new Promise((resolve) => {
    finish = resolve
  }))
  const { destination, choose } = scope.run(useTransferPreference)!
  user.state.data.uid = 202
  expect(destination.value.cid).toBeNull()
  files.mockResolvedValueOnce({ state: true, path: [root] })
  await choose(async () => root)
  finish({ state: true, path: [root, inbox] })
  await Promise.resolve()
  await Promise.resolve()
  expect(destination.value).toEqual({ source: 'global', cid: '0', path: [root] })
  expect(localStorage.getItem(first)).toBe('42')
  expect(localStorage.getItem(second)).toBe('0')
})

it('账号在选目录过程中切换再返回，旧的确认结果作废', async () => {
  const { choose, destination } = scope.run(useTransferPreference)!
  await choose(async () => {
    user.state.data.uid = 202
    user.state.data.uid = 101
    return inbox
  })
  expect(files).not.toHaveBeenCalled()
  expect(localStorage.length).toBe(0)
  expect(destination.value.cid).toBeNull()
})

it('读到无效目录时保留配置，直到明确选定新目标。写入失败不会假装已生效', async () => {
  localStorage.setItem(first, '42')
  localStorage.setItem('115Master_user_settings', '{"theme":"dark"}')
  files.mockResolvedValueOnce({ state: true, path: [root] })
  const { destination, choose, error } = scope.run(useTransferPreference)!
  await vi.waitFor(() => expect(destination.value.error).toContain('失效'))
  expect(localStorage.getItem(first)).toBe('42')
  files.mockResolvedValueOnce({ state: true, path: [root] })
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new Error('拒绝存储')
  })
  await choose(async () => root)
  expect(error.value).toContain('无法保存')
  expect(destination.value.cid).toBeNull()
  expect(localStorage.getItem(first)).toBe('42')
  expect(localStorage.getItem('115Master_user_settings')).toBe('{"theme":"dark"}')
})

it('另一标签页更改偏好或清空存储时，本页同步目录', async () => {
  const { destination } = scope.run(useTransferPreference)!
  files.mockResolvedValueOnce({ state: true, path: [root, inbox] })
  localStorage.setItem(first, '42')
  window.dispatchEvent(new StorageEvent('storage', { key: first }))
  await vi.waitFor(() => expect(destination.value.path).toEqual([root, inbox]))
  localStorage.clear()
  window.dispatchEvent(new StorageEvent('storage'))
  expect(destination.value.cid).toBeNull()
})
