// @vitest-environment jsdom

import type { ActionMetadata } from '@115master/shared/shortcuts'
import { afterEach, expect, it, vi } from 'vitest'
import { createApp, h } from 'vue'
import ShortcutsItem from '../ShortcutsItem'

let app: ReturnType<typeof createApp> | undefined

afterEach(() => {
  app?.unmount()
  document.body.replaceChildren()
})

function mount(action: ActionMetadata, keyBindings: string[], modified = false) {
  const host = document.createElement('div')
  document.body.append(host)
  const edit = vi.fn()
  const reset = vi.fn()
  app = createApp({ render: () => h(ShortcutsItem, { action, keyBindings, modified, onEdit: edit, onReset: reset }) })
  app.mount(host)
  return { host, edit, reset }
}

it('opens the selected binding slot or a new binding', () => {
  const { host, edit } = mount({ name: '移动到', maxShortcuts: 2 }, ['m'])
  host.querySelector<HTMLButtonElement>('[aria-label="移动到：M"]')!.click()
  host.querySelector<HTMLButtonElement>('[aria-label="为移动到添加快捷键"]')!.click()
  expect(edit.mock.calls).toEqual([[0], [1]])
})

it('shows fixed keys without editing controls', () => {
  const { host } = mount({ name: '全选', fixed: true }, ['Control+a'])
  expect(host.querySelector('kbd')?.textContent).toBe('Ctrl + A')
  expect(host.querySelector('button')).toBeNull()
})

it('keeps a cleared progress slot between the neighboring bindings', () => {
  const { host, edit, reset } = mount({ name: '进度', bindingSlots: ['0%', '10%', '20%'] }, ['0', '', '2'], true)
  host.querySelector<HTMLButtonElement>('[aria-label="进度 10%：添加快捷键"]')!.click()
  host.querySelector<HTMLButtonElement>('[aria-label="重置进度快捷键"]')!.click()
  expect(edit).toHaveBeenCalledWith(1)
  expect(reset).toHaveBeenCalledOnce()
  expect(host.querySelector('[aria-label="进度 20%：2"]')).not.toBeNull()
})
