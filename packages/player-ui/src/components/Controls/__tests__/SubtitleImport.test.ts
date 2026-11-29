// @vitest-environment jsdom

import { getByRole } from '@testing-library/dom'
import { expect, it, vi } from 'vitest'
import { createApp, h } from 'vue'
import SubtitleImport from '../SubtitleImport'

it.each([
  { label: undefined, ariaLabel: undefined, text: '外部字幕' },
  { label: '网盘文件', ariaLabel: '从网盘选择', text: '网盘文件' },
])('外部字幕导入以 $text 显示并触发选择', ({ label, ariaLabel, text }) => {
  const host = document.createElement('div')
  const pick = vi.fn()
  const app = createApp({
    setup: () => () => h(SubtitleImport, {
      busy: false,
      picking: false,
      error: null,
      canPick: true,
      pickLabel: label,
      pickAriaLabel: ariaLabel,
      onPick: pick,
    }),
  })
  app.mount(host)
  try {
    const button = getByRole(host, 'button', { name: ariaLabel ?? text })
    expect(button.textContent?.trim()).toBe(text)
    button.click()
    expect(pick).toHaveBeenCalledOnce()
  }
  finally {
    app.unmount()
  }
})
