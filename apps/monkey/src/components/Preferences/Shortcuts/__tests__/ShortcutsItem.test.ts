// @vitest-environment jsdom

import type { ShortcutsPreference } from '@115master/shared/shortcuts'
import { useShortcutsModel } from '@115master/ui'
import { afterEach, expect, it } from 'vitest'
import { createApp, h, nextTick, ref } from 'vue'
import ShortcutsItem from '../ShortcutsItem'

let app: ReturnType<typeof createApp> | undefined

afterEach(() => {
  app?.unmount()
  document.body.replaceChildren()
})

function mount(bindings: string[], customBindings?: string[], maxShortcuts?: number, bindingSlots?: readonly string[]) {
  const host = document.createElement('div')
  document.body.append(host)
  const action = { name: '测试动作', maxShortcuts, bindingSlots }
  const preference = ref<ShortcutsPreference>({
    actionKeyBindings: customBindings ? { test: customBindings } : {},
  })
  const model = useShortcutsModel(preference, () => ({
    actionMap: { test: action, openFolder: { name: '打开文件夹' } },
    actionKeyBindings: { test: bindings, openFolder: ['Space'] },
  }))
  app = createApp({
    setup: () => () => h(ShortcutsItem, {
      'actionKey': 'test',
      action,
      'keyBindings': model.mergedActionKeyBindings.value.test,
      model,
      'onUpdate:keyBindings': (value: string[]) => model.updateActionKeyBindings('test', value),
      'onReset': () => model.resetActionKeyBindings('test'),
    }),
  })
  app.mount(host)
  return { host, model }
}

it('shows each binding as a directly editable key without expanding an action', () => {
  const { host } = mount(['k', 'j'])
  expect(host.querySelector('[aria-label="测试动作：K"]')).not.toBeNull()
  expect(host.querySelector('[aria-label="测试动作：J"]')).not.toBeNull()
  expect(host.textContent).toContain('或')
  expect(host.querySelector('[aria-expanded]')).toBeNull()
  expect(host.querySelector('[aria-label="删除测试动作：K"]')).not.toBeNull()
  expect(host.querySelector('[aria-label="删除测试动作：J"]')).not.toBeNull()
})

it('shows the add control immediately for an action with no bindings', () => {
  const { host } = mount([])
  expect(host.querySelector('[aria-label="测试动作：添加快捷键"]')).not.toBeNull()
})

it('preserves the unfinished binding when cancelling before editing another key', async () => {
  const { host, model } = mount(['k', 'j'])
  const first = host.querySelector<HTMLButtonElement>('[aria-label="测试动作：K"]')!
  const second = host.querySelector<HTMLButtonElement>('[aria-label="测试动作：J"]')!
  first.click()
  first.dispatchEvent(new KeyboardEvent('keydown', { key: 'p', code: 'KeyP', bubbles: true, cancelable: true }))
  first.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
  await nextTick()
  second.click()
  second.dispatchEvent(new KeyboardEvent('keydown', { key: 'q', code: 'KeyQ', bubbles: true, cancelable: true }))
  second.dispatchEvent(new KeyboardEvent('keyup', { key: 'q', code: 'KeyQ', bubbles: true, cancelable: true }))
  await nextTick()
  expect(model.recordState.isRecording.value).toBe(false)
  expect(model.mergedActionKeyBindings.value.test).toEqual(['k', 'q'])
  expect(host.querySelector('[aria-label="测试动作：K"]')).not.toBeNull()
})

it.each([
  { bindings: ['Space'], index: 0, nextLabel: '添加快捷键' },
  { bindings: ['Space', 'k'], index: 0, nextLabel: 'K' },
  { bindings: ['Space', 'k'], index: 1, nextLabel: 'Space' },
])('moves focus to $nextLabel after removing binding $index from $bindings', async ({ bindings, index, nextLabel }) => {
  const { host, model } = mount(bindings)
  const recorder = host.querySelectorAll<HTMLButtonElement>('[aria-label^="测试动作："]')[index]!
  const remove = host.querySelector<HTMLButtonElement>(`[aria-label="删除${recorder.getAttribute('aria-label')}"]`)!
  remove.focus()
  remove.click()
  await nextTick()
  expect(model.mergedActionKeyBindings.value.test).toEqual(bindings.filter((_, item) => item !== index))
  const next = host.querySelector<HTMLButtonElement>(`[aria-label="测试动作：${nextLabel}"]`)
  expect(next).not.toBeNull()
  expect(document.activeElement).toBe(next)
  expect(model.recordState.isRecording.value).toBe(false)
})

it('restores defaults and returns keyboard focus to the first binding', async () => {
  const { host, model } = mount(['k'], ['j'])
  const reset = host.querySelector<HTMLButtonElement>('[aria-label="重置测试动作快捷键"]')!
  reset.focus()
  reset.click()
  await nextTick()
  expect(model.mergedActionKeyBindings.value.test).toEqual(['k'])
  expect(document.activeElement).toBe(host.querySelector('[aria-label="测试动作：K"]'))
})

it('shows conflict feedback alongside the visible binding', () => {
  const { host } = mount(['Space'])
  expect(host.textContent).toContain('重复')
  expect(host.textContent).toContain('打开文件夹')
  expect(host.textContent).not.toContain('快捷键冲突')
  expect(host.querySelector('[aria-label="测试动作：Space"]')?.getAttribute('aria-invalid')).toBe('true')
})

it('identifies a repeated binding within the same action', () => {
  const { host } = mount(['k', 'k'])
  expect(host.textContent).toContain('快捷键冲突')
})

it('focuses the new binding when adding it reaches the maximum and removes the add control', async () => {
  const { host, model } = mount([], undefined, 1)
  const add = host.querySelector<HTMLButtonElement>('[aria-label="测试动作：添加快捷键"]')!
  add.click()
  add.dispatchEvent(new KeyboardEvent('keydown', { key: 'j', code: 'KeyJ', bubbles: true, cancelable: true }))
  add.dispatchEvent(new KeyboardEvent('keyup', { key: 'j', code: 'KeyJ', bubbles: true, cancelable: true }))
  await nextTick()
  expect(model.mergedActionKeyBindings.value.test).toEqual(['j'])
  expect(host.querySelector('[aria-label="测试动作：添加快捷键"]')).toBeNull()
  const binding = host.querySelector<HTMLButtonElement>('[aria-label="测试动作：J"]')
  expect(binding).not.toBeNull()
  expect(document.activeElement).toBe(binding)
  expect(model.recordState.isRecording.value).toBe(false)
})

it('keeps every numeric binding visible and preserves its configured order', () => {
  const bindings = ['9', '0', '8', '1', '7', '2', '6', '3', '5', '4']
  const { host } = mount(bindings)
  const recorders = [...host.querySelectorAll<HTMLButtonElement>('[aria-label^="测试动作："]')]
    .filter(button => !button.getAttribute('aria-label')?.includes('添加快捷键'))
  expect(recorders.map(button => button.textContent?.trim())).toEqual(bindings)
})

it('uses an existing empty binding as the sole add slot', () => {
  const { host } = mount([''])
  expect(host.querySelectorAll('[aria-label="测试动作：添加快捷键"]')).toHaveLength(1)
})

const percentageSlots = ['0%', '10%', '20%', '30%', '40%', '50%', '60%', '70%', '80%', '90%']
const percentageBindings = ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9']

it('shows the percentage label for each of the ten fixed binding slots', () => {
  const { host } = mount(percentageBindings, undefined, 10, percentageSlots)
  for (const [index, slot] of percentageSlots.entries()) {
    expect([...host.querySelectorAll('*')].some(element => element.textContent === slot)).toBe(true)
    expect(host.querySelector(`[aria-label="测试动作 ${slot}：${percentageBindings[index]}"]`)).not.toBeNull()
  }
  expect(host.querySelectorAll('[aria-label^="测试动作 "]')).toHaveLength(10)
  expect(host.querySelector('[aria-label="测试动作：添加快捷键"]')).toBeNull()
})

it('clears and refills the 20% slot without moving the 30% binding', async () => {
  const { host, model } = mount(percentageBindings, undefined, 10, percentageSlots)
  const remove = host.querySelector<HTMLButtonElement>('[aria-label="删除测试动作 20%：2"]')
  expect(remove).not.toBeNull()
  remove!.click()
  await nextTick()
  expect(model.mergedActionKeyBindings.value.test).toEqual(['0', '1', '', '3', '4', '5', '6', '7', '8', '9'])
  expect(host.querySelector('[aria-label="测试动作 30%：3"]')).not.toBeNull()
  const empty = host.querySelector<HTMLButtonElement>('[aria-label="测试动作 20%：添加快捷键"]')
  expect(empty).not.toBeNull()
  expect(document.activeElement).toBe(empty)
  empty!.click()
  empty!.dispatchEvent(new KeyboardEvent('keydown', { key: 'j', code: 'KeyJ', bubbles: true, cancelable: true }))
  empty!.dispatchEvent(new KeyboardEvent('keyup', { key: 'j', code: 'KeyJ', bubbles: true, cancelable: true }))
  await nextTick()
  expect(model.mergedActionKeyBindings.value.test).toEqual(['0', '1', 'j', '3', '4', '5', '6', '7', '8', '9'])
  expect(host.querySelector('[aria-label="测试动作 20%：J"]')).not.toBeNull()
  expect(host.querySelector('[aria-label="测试动作 30%：3"]')).not.toBeNull()
  expect(model.recordState.isRecording.value).toBe(false)
})

it('keeps all percentage slot labels after replacing a number with a letter', async () => {
  const { host, model } = mount(percentageBindings, undefined, 10, percentageSlots)
  const recorder = host.querySelector<HTMLButtonElement>('[aria-label="测试动作 20%：2"]')
  expect(recorder).not.toBeNull()
  recorder!.click()
  recorder!.dispatchEvent(new KeyboardEvent('keydown', { key: 'j', code: 'KeyJ', bubbles: true, cancelable: true }))
  recorder!.dispatchEvent(new KeyboardEvent('keyup', { key: 'j', code: 'KeyJ', bubbles: true, cancelable: true }))
  await nextTick()
  for (const slot of percentageSlots)
    expect([...host.querySelectorAll('*')].some(element => element.textContent === slot)).toBe(true)
  expect(host.querySelectorAll('[aria-label^="测试动作 "]')).toHaveLength(10)
  expect(host.querySelector('[aria-label="测试动作 20%：J"]')).not.toBeNull()
  expect(host.querySelector('[aria-label="测试动作 30%：3"]')).not.toBeNull()
  expect(host.textContent).not.toContain('或')
  expect(model.mergedActionKeyBindings.value.test[2]).toBe('j')
})

it('shows ten empty fixed slots for cleared bindings and fills only the selected slot', async () => {
  const { host, model } = mount(percentageBindings, [], 10, percentageSlots)
  for (const slot of percentageSlots) {
    expect([...host.querySelectorAll('*')].some(element => element.textContent === slot)).toBe(true)
    expect(host.querySelector(`[aria-label="测试动作 ${slot}：添加快捷键"]`)).not.toBeNull()
  }
  expect(host.querySelectorAll('[aria-label^="测试动作 "]')).toHaveLength(10)
  const empty = host.querySelector<HTMLButtonElement>('[aria-label="测试动作 80%：添加快捷键"]')!
  empty.click()
  empty.dispatchEvent(new KeyboardEvent('keydown', { key: 'j', code: 'KeyJ', bubbles: true, cancelable: true }))
  empty.dispatchEvent(new KeyboardEvent('keyup', { key: 'j', code: 'KeyJ', bubbles: true, cancelable: true }))
  await nextTick()
  expect(model.mergedActionKeyBindings.value.test).toEqual(['', '', '', '', '', '', '', '', 'j', ''])
  expect(host.querySelector('[aria-label="测试动作 80%：J"]')).not.toBeNull()
  expect(host.querySelector('[aria-label="测试动作 90%：添加快捷键"]')).not.toBeNull()
  expect(model.recordState.isRecording.value).toBe(false)
})
