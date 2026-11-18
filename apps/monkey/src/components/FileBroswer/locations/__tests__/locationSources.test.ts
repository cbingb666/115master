import { describe, expect, it } from 'vitest'
import { createRootLocationSource, createShortcutLocationSource } from '../locationSources'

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
})
