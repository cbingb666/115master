import { createPinia, disposePinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useDriveSpaceInfoStore } from '../driveSpaceInfo'

const mocks = vi.hoisted(() => ({
  space: vi.fn(),
  warn: vi.fn(),
  reportError: vi.fn(),
}))

vi.mock('@/utils/drive115Instance', () => ({
  drive115: {
    file: { getFilesIndexInfo: mocks.space },
  },
}))

vi.mock('@/utils/logger', () => ({
  appLogger: { warn: mocks.warn },
}))

let pinia: ReturnType<typeof createPinia>

beforeEach(() => {
  vi.resetAllMocks()
  vi.stubGlobal('reportError', mocks.reportError)
  pinia = createPinia()
  setActivePinia(pinia)
})

afterEach(() => {
  disposePinia(pinia)
  vi.unstubAllGlobals()
})

it('网盘容量请求失败时保留错误和诊断、不上报全局异常，重试成功后恢复', async () => {
  const response = {
    state: true,
    data: {
      space_info: {
        all_total: { size: 1024, size_format: '1 KB' },
        all_use: { size: 0, size_format: '0 B' },
        all_remain: { size: 1024, size_format: '1 KB' },
      },
    },
  }
  const failure = new Error('统计数据暂不可用')
  mocks.space.mockRejectedValueOnce(failure).mockResolvedValueOnce(response)
  const store = useDriveSpaceInfoStore()

  await vi.waitFor(() => {
    expect(store.error).toBe(failure)
    expect(store.isLoading).toBe(false)
  })
  expect(store.state).toBeNull()
  expect(mocks.reportError).not.toHaveBeenCalled()
  expect(mocks.warn).toHaveBeenCalledExactlyOnceWith(expect.any(String), failure)

  await store.execute()

  expect(mocks.space).toHaveBeenCalledTimes(2)
  expect(store.state).toEqual(response)
  expect(store.error).toBeUndefined()
  expect(store.isLoading).toBe(false)
  expect(mocks.reportError).not.toHaveBeenCalled()
  expect(mocks.warn).toHaveBeenCalledOnce()
})
