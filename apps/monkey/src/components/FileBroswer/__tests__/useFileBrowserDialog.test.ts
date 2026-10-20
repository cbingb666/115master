// @vitest-environment jsdom
import { beforeEach, expect, it, vi } from 'vitest'
import { useFileBrowserDialog } from '../useFileBrowserDialog'

const mocks = vi.hoisted(() => ({
  modal: { open: vi.fn() },
  dispose: vi.fn(),
}))

vi.mock('@/app/modal', () => ({ useAppModal: () => mocks.modal }))
vi.mock('@/app/router', () => ({ router: {} }))
vi.mock('../FileBroswer', () => ({ default: {} }))
vi.mock('@/hooks/useDriveNav', () => ({
  useQueryNav: () => ({ dispose: mocks.dispose }),
}))
vi.mock('@/store/shortcutList', () => ({
  useShortcutStore: () => ({ items: [], error: null, load: vi.fn().mockResolvedValue(undefined) }),
}))
vi.mock('@/utils/drive115Instance', () => ({
  drive115: {
    offline: { getOfflineDownloadPath: vi.fn().mockResolvedValue({ state: true, data: [] }) },
    file: { getMoveTargets: vi.fn().mockResolvedValue({ state: true, data: { list: [] } }) },
  },
}))

beforeEach(() => {
  mocks.modal.open.mockReset()
  mocks.dispose.mockReset()
  mocks.modal.open.mockReturnValue({
    close: vi.fn(),
    closed: Promise.resolve({ reason: 'dismiss' }),
  })
})

it('uses upload wording when choosing an upload destination', async () => {
  const result = useFileBrowserDialog().pick({ intent: 'upload', initialCid: '42' })
  expect(mocks.modal.open).toHaveBeenCalledWith(expect.objectContaining({
    label: '上传到',
    confirmText: '上传到此目录',
  }))
  await expect(result).resolves.toBe(false)
  expect(mocks.dispose).toHaveBeenCalledOnce()
})
