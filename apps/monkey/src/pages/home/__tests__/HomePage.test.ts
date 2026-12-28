// @vitest-environment jsdom

import { afterEach, expect, it, vi } from 'vitest'
import { onHistoryStorage } from '@/pages/video/data/historyAccount'
import { userSettings } from '@/utils/userSettings'
import HomePage from '../index'

vi.mock('iconify-icon', () => ({}))
vi.mock('@/pages/video/data/historyAccount', () => ({ onHistoryStorage: vi.fn() }))
vi.mock('../FileListMod', () => ({ default: class { destroy() {} } }))
vi.mock('../TopFilePathMod', () => ({ TopFilePathMod: class { destroy() {} } }))

afterEach(() => {
  document.body.replaceChildren()
  vi.unstubAllGlobals()
  localStorage.clear()
})

it('重复初始化同一官方文件页时只挂载一个可切换的预览按钮，卸载后可重新进入', () => {
  vi.stubGlobal('Main', { CONFIG: { TopPanelBox: '#top-panel' } })
  document.body.innerHTML = '<div id="top-panel"><div><a class="button" menu="offline_task">云下载</a></div></div>'
  const official = document.querySelector('[menu="offline_task"]')
  const buttons = () => document.querySelectorAll<HTMLAnchorElement>('[title="开启文件预览"]')

  for (let round = 0; round < 2; round++) {
    const home = new HomePage()
    const duplicate = new HomePage()
    try {
      expect(buttons()).toHaveLength(1)
      expect(document.querySelectorAll('.master-offline-task-btn')).toHaveLength(1)
      duplicate.destroy()
      window.dispatchEvent(new StorageEvent('storage'))
      expect(onHistoryStorage).toHaveBeenCalledTimes(round + 1)
      const button = buttons()[0]!
      button.click()
      expect(userSettings.value.enableFilelistPreview).toBe(false)
      expect(button.classList.contains('active')).toBe(false)
      button.click()
      expect(userSettings.value.enableFilelistPreview).toBe(true)
      expect(button.classList.contains('active')).toBe(true)
    }
    finally {
      duplicate.destroy()
      home.destroy()
    }
    expect(buttons()).toHaveLength(0)
    expect(document.querySelector('[menu="offline_task"]')).toBe(official)
    window.dispatchEvent(new StorageEvent('storage'))
    expect(onHistoryStorage).toHaveBeenCalledTimes(round + 1)
  }
})
