// @vitest-environment jsdom

import type { ShortcutsPreference } from '@115master/shared/shortcuts'
import { matchAction } from '@115master/shared/shortcuts'
import { createModalService, ModalHost, useShortcutsModel } from '@115master/ui'
import { afterEach, expect, it } from 'vitest'
import { createApp, h, nextTick, ref } from 'vue'
import ShortcutsPreferences from '../ShortcutsPreferences'

let app: ReturnType<typeof createApp> | undefined

afterEach(() => {
  app?.unmount()
  document.body.replaceChildren()
})

it('searches, records and resets shortcuts for a file action directory', async () => {
  const files = { key: 'files', name: '文件管理' }
  const preference = ref<ShortcutsPreference>({ actionKeyBindings: {} })
  const model = useShortcutsModel(preference, () => ({
    actionMap: {
      openFolder: { name: '打开文件夹', group: files },
      statistics: { name: '文件统计' },
    },
    actionKeyBindings: { openFolder: ['Control+o'], statistics: ['Alt+s'] },
  }))
  const modal = createModalService({
    messages: { confirm: '确认', cancel: '取消', inputLabel: '输入', requiredError: '必填' },
    onError: (error) => { throw error },
  })
  const host = document.createElement('div')
  const searchTarget = document.createElement('div')
  document.body.append(host, searchTarget)
  app = createApp({
    render: () => h(ModalHost, { service: modal }, {
      default: () => h(ShortcutsPreferences, {
        model,
        exportFilePrefix: 'file-shortcuts',
        headerSearchTarget: searchTarget,
      }),
    }),
  })
  app.mount(host)
  await nextTick()

  const search = searchTarget.querySelector<HTMLInputElement>('[aria-label="搜索快捷键"]')!
  search.value = '文件管理 ctrl+o'
  search.dispatchEvent(new Event('input', { bubbles: true }))
  await nextTick()
  const recorder = host.querySelector<HTMLButtonElement>('[aria-label="打开文件夹：Ctrl + O"]')!
  expect(host.querySelector('[aria-label="文件统计快捷键"]')).toBeNull()
  recorder.click()
  const keys = { code: 'KeyN', key: 'N', ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true }
  const keydown = new KeyboardEvent('keydown', keys)
  recorder.dispatchEvent(keydown)
  recorder.dispatchEvent(new KeyboardEvent('keyup', keys))
  await nextTick()
  await nextTick()

  expect(document.activeElement).toBe(search)
  expect(host.textContent).toContain('没有匹配的快捷键')
  expect(matchAction(keydown, model.mergedActionKeyBindings.value, { openFolder: 'open', statistics: 'stats' }))
    .toMatchObject({ actionKey: 'openFolder', action: 'open' })
  expect(JSON.parse(model.exportPreference())).toEqual({ actionKeyBindings: { openFolder: ['Control+Shift+n'] } })

  searchTarget.querySelector<HTMLButtonElement>('[aria-label="清空搜索"]')!.click()
  await nextTick()
  host.querySelector<HTMLButtonElement>('[aria-label="重置打开文件夹快捷键"]')!.click()
  await nextTick()
  expect(host.querySelector('[aria-label="打开文件夹：Ctrl + O"]')).not.toBeNull()

  expect(model.importPreference('{"actionKeyBindings":{"statistics":null}}')).toBe(true)
  await nextTick()
  expect(host.querySelector('[aria-label="文件统计：添加快捷键"]')).not.toBeNull()
  expect(JSON.parse(model.exportPreference())).toEqual({ actionKeyBindings: { statistics: [] } })
})
