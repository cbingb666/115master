import { describe, expect, it, vi } from 'vitest'
import {
  createDefaultLocationSource,
  createRecentLocationSource,
  createRootLocationSource,
  createShortcutLocationSource,
  shareOfflineDownloadPath,
} from '../locationSources'

describe('file browser location sources', () => {
  it('maps root and server shortcuts without changing shortcut order', async () => {
    const load = async () => {}
    const root = createRootLocationSource()
    const shortcuts = createShortcutLocationSource({
      items: [
        { id: '20', name: '电影' },
        { id: '30', name: '字幕' },
      ],
      error: null,
      load,
    })
    const signal = new AbortController().signal

    await expect(root.load(signal)).resolves.toEqual([
      { key: 'root:0', label: '全部文件', cid: '0' },
    ])
    await expect(shortcuts.load(signal)).resolves.toEqual([
      { key: 'shortcut:20', label: '电影', cid: '20' },
      { key: 'shortcut:30', label: '字幕', cid: '30' },
    ])
  })

  it('loads default directory and recent save folders via one shared downpath request', async () => {
    const getOfflineDownloadPath = vi.fn().mockResolvedValue({
      state: true,
      data: [
        { file_id: '202', file_name: '云下载' },
        { file_id: '301', file_name: '4K 蓝光电影' },
      ],
    })
    const shared = shareOfflineDownloadPath({ getOfflineDownloadPath })
    const defaultSource = createDefaultLocationSource(shared)
    const recentSource = createRecentLocationSource(shared)
    const signal = new AbortController().signal

    const [defaultItems, recentItems] = await Promise.all([
      defaultSource.load(signal),
      recentSource.load(signal),
    ])

    expect(getOfflineDownloadPath).toHaveBeenCalledTimes(1)
    expect(defaultItems).toEqual([
      { key: 'default:202', label: '云下载', cid: '202' },
    ])
    expect(recentItems).toEqual([
      { key: 'recent:202', label: '云下载', cid: '202' },
      { key: 'recent:301', label: '4K 蓝光电影', cid: '301' },
    ])
  })
})
