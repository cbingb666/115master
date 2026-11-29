// @vitest-environment jsdom

import { afterEach, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, ref } from 'vue'
import { useRecordState } from '@/preferences/shortcuts/useShortcutsModel'
import KeyRecorder from '../KeyRecorder'

let app: ReturnType<typeof createApp> | undefined

afterEach(() => {
  app?.unmount()
  document.body.replaceChildren()
})

function mount(initialValue = 'Space', iconOnly = false) {
  const host = document.createElement('div')
  document.body.append(host)
  const value = ref(initialValue)
  const update = vi.fn((binding: string) => {
    value.value = binding
  })
  const state = useRecordState()
  app = createApp({
    setup: () => () => h('div', [
      h(KeyRecorder, { 'modelValue': value.value, 'onUpdate:modelValue': update, 'recordState': state, iconOnly }),
      h('button', { 'aria-label': '其他控件' }, '其他控件'),
      h('output', value.value || '未绑定'),
    ]),
  })
  app.mount(host)
  const recorder = host.querySelector<HTMLElement>('[aria-label^="快捷键："]')!
  const outside = host.querySelector<HTMLButtonElement>('[aria-label="其他控件"]')!
  const output = host.querySelector('output')!
  return { host, recorder, outside, output, update, state }
}

async function key(target: HTMLElement, type: 'keydown' | 'keyup', init: KeyboardEventInit) {
  const event = new KeyboardEvent(type, { bubbles: true, cancelable: true, ...init })
  target.dispatchEvent(event)
  await nextTick()
  return event
}

it('spaces every separator in a shortcut with multiple modifiers', () => {
  const { recorder } = mount('Control+Shift+ArrowRight')
  expect(recorder.textContent?.trim()).toBe('Ctrl + ⇧ + →')
})

it('removes a binding directly from browsing without starting a recording', async () => {
  const { host, recorder, output, update, state } = mount()
  const remove = host.querySelector<HTMLButtonElement>('[aria-label="删除快捷键：Space"]')
  expect(remove).not.toBeNull()
  remove!.focus()
  remove!.click()
  await nextTick()
  expect(output.textContent).toBe('未绑定')
  expect(update).toHaveBeenCalledExactlyOnceWith('')
  expect(state.isRecording.value).toBe(false)
  expect(document.activeElement).toBe(recorder)
})

it('keeps cancellation as the only action during recording and restores browsing after cancel', async () => {
  const { host, recorder, output, update } = mount()
  recorder.click()
  await nextTick()
  expect(host.querySelector('[aria-label^="删除快捷键"]')).toBeNull()
  const cancel = host.querySelector<HTMLButtonElement>('[aria-label="取消快捷键录入"]')!
  cancel.click()
  await nextTick()
  expect(output.textContent).toBe('Space')
  expect(update).not.toHaveBeenCalled()
  expect(host.querySelector('[aria-label="删除快捷键：Space"]')).not.toBeNull()
  expect(document.activeElement).toBe(recorder)
})

it('only focuses on Tab navigation and requires explicit activation before recording', async () => {
  const { recorder, output, update, state } = mount()
  recorder.focus()
  await nextTick()
  expect(state.isRecording.value).toBe(false)
  await key(recorder, 'keydown', { key: 'k', code: 'KeyK' })
  await key(recorder, 'keyup', { key: 'k', code: 'KeyK' })
  expect(output.textContent).toBe('Space')
  expect(update).not.toHaveBeenCalled()
  recorder.click()
  await nextTick()
  expect(state.isRecording.value).toBe(true)
  expect(recorder.textContent).toContain('按下快捷键')
  expect(recorder.textContent).toContain('Esc 取消')
})

it.each([
  { key: 'Enter', code: 'Enter' },
  { key: ' ', code: 'Space' },
])('starts recording with $code without binding the activation key', async (activation) => {
  const { recorder, output, update, state } = mount()
  recorder.focus()
  const event = await key(recorder, 'keydown', activation)
  await key(recorder, 'keyup', activation)
  expect(event.defaultPrevented).toBe(true)
  expect(state.isRecording.value).toBe(true)
  expect(output.textContent).toBe('Space')
  expect(update).not.toHaveBeenCalled()
  await key(recorder, 'keydown', { key: 'j', code: 'KeyJ' })
  await key(recorder, 'keyup', { key: 'j', code: 'KeyJ' })
  expect(output.textContent).toBe('j')
  expect(update).toHaveBeenCalledExactlyOnceWith('j')
  expect(document.activeElement).toBe(recorder)
})

it('preserves the binding when focus leaves without a completed recording', async () => {
  const { recorder, outside, output, update, state } = mount()
  recorder.focus()
  recorder.click()
  await nextTick()
  outside.focus()
  await nextTick()
  expect(output.textContent).toBe('Space')
  expect(update).not.toHaveBeenCalled()
  expect(state.isRecording.value).toBe(false)
})

it.each([false, true])('allows native Tab navigation (shift: %s) without updating the binding', async (shiftKey) => {
  const { recorder, outside, output, update, state } = mount()
  recorder.focus()
  recorder.click()
  await nextTick()
  const event = await key(recorder, 'keydown', { key: 'Tab', shiftKey })
  expect(event.defaultPrevented).toBe(false)
  outside.focus()
  await nextTick()
  expect(output.textContent).toBe('Space')
  expect(update).not.toHaveBeenCalled()
  expect(state.isRecording.value).toBe(false)
})

it('consumes Escape and cancels even an unfinished new binding', async () => {
  const { recorder, output, update, state } = mount()
  const parent = vi.fn()
  recorder.parentElement!.addEventListener('keydown', parent)
  recorder.focus()
  recorder.click()
  await key(recorder, 'keydown', { key: 'k', code: 'KeyK', ctrlKey: true })
  const event = await key(recorder, 'keydown', { key: 'Escape' })
  await key(recorder, 'keyup', { key: 'k', code: 'KeyK' })
  expect(event.defaultPrevented).toBe(true)
  expect(parent.mock.calls.some(([event]) => event.key === 'Escape')).toBe(false)
  expect(output.textContent).toBe('Space')
  expect(update).not.toHaveBeenCalled()
  expect(state.isRecording.value).toBe(false)
})

it.each([
  { key: 'Control', code: 'ControlLeft', ctrlKey: true },
  { key: 'Shift', code: 'ShiftLeft', shiftKey: true },
  { key: 'Alt', code: 'AltLeft', altKey: true },
  { key: 'Meta', code: 'MetaLeft', metaKey: true },
])('preserves the binding after pressing only $key and leaving', async (modifier) => {
  const { recorder, outside, output, update } = mount()
  recorder.focus()
  recorder.click()
  await key(recorder, 'keydown', modifier)
  await key(recorder, 'keyup', { key: modifier.key, code: modifier.code })
  outside.focus()
  await nextTick()
  expect(output.textContent).toBe('Space')
  expect(update).not.toHaveBeenCalled()
})

it('commits a completed combination exactly once and releases recording state', async () => {
  const { recorder, output, update, state } = mount()
  recorder.focus()
  recorder.click()
  await key(recorder, 'keydown', { key: 'k', code: 'KeyK', ctrlKey: true })
  await key(recorder, 'keyup', { key: 'k', code: 'KeyK', ctrlKey: true })
  expect(output.textContent).toBe('Control+k')
  expect(update).toHaveBeenCalledExactlyOnceWith('Control+k')
  expect(state.isRecording.value).toBe(false)
  expect(document.activeElement).toBe(recorder)
})

it('discards an unfinished key on blur and only clears on explicit removal', async () => {
  const { host, recorder, outside, output, update } = mount()
  recorder.focus()
  recorder.click()
  await key(recorder, 'keydown', { key: 'k', code: 'KeyK' })
  outside.focus()
  await nextTick()
  expect(output.textContent).toBe('Space')
  expect(update).not.toHaveBeenCalled()
  const remove = host.querySelector<HTMLButtonElement>('[aria-label="删除快捷键：Space"]')!
  remove.focus()
  await nextTick()
  remove.click()
  await nextTick()
  expect(output.textContent).toBe('未绑定')
  expect(update).toHaveBeenCalledExactlyOnceWith('')
})

it('releases shared recording state when unmounted while focused', async () => {
  const { recorder, state } = mount()
  recorder.focus()
  recorder.click()
  await nextTick()
  app?.unmount()
  app = undefined
  expect(state.isRecording.value).toBe(false)
})

it('separates browsing removal from the recording cancellation action', async () => {
  const { host, recorder, outside } = mount()
  expect(host.querySelector('[aria-label="删除快捷键：Space"]')).not.toBeNull()
  expect(host.querySelector('[aria-label="取消快捷键录入"]')).toBeNull()
  recorder.click()
  await nextTick()
  expect(host.querySelector('[aria-label^="删除快捷键"]')).toBeNull()
  expect(host.querySelector('[aria-label="取消快捷键录入"]')).not.toBeNull()
  outside.focus()
  await nextTick()
  expect(host.querySelector('[aria-label="删除快捷键：Space"]')).not.toBeNull()
  expect(host.querySelector('[aria-label="取消快捷键录入"]')).toBeNull()
})

it('supports moving keyboard focus from a browsed key to its removal action', async () => {
  const { host, recorder, output, state, update } = mount()
  recorder.focus()
  await key(recorder, 'keydown', { key: 'k', code: 'KeyK' })
  const remove = host.querySelector<HTMLButtonElement>('[aria-label="删除快捷键：Space"]')!
  remove.focus()
  await nextTick()
  expect(state.isRecording.value).toBe(false)
  expect(host.contains(remove)).toBe(true)
  expect(document.activeElement).toBe(remove)
  expect(output.textContent).toBe('Space')
  remove.click()
  await nextTick()
  expect(output.textContent).toBe('未绑定')
  expect(update).toHaveBeenCalledExactlyOnceWith('')
  expect(document.activeElement).toBe(recorder)
  expect(host.querySelector('[aria-label="取消快捷键录入"]')).toBeNull()
})

it('cancels from its action button without changing the binding and returns focus to the key', async () => {
  const { host, recorder, output, update, state } = mount()
  recorder.click()
  await key(recorder, 'keydown', { key: 'k', code: 'KeyK' })
  const cancel = host.querySelector<HTMLButtonElement>('[aria-label="取消快捷键录入"]')!
  cancel.focus()
  await nextTick()
  expect(state.isRecording.value).toBe(false)
  cancel.click()
  await nextTick()
  expect(output.textContent).toBe('Space')
  expect(update).not.toHaveBeenCalled()
  expect(document.activeElement).toBe(recorder)
  expect(host.querySelector('[aria-label="删除快捷键：Space"]')).not.toBeNull()
})

it('cancels on Tab before focus moves and never commits an unfinished combination', async () => {
  const { host, recorder, output, state, update } = mount()
  recorder.click()
  await key(recorder, 'keydown', { key: 'k', code: 'KeyK' })
  const event = await key(recorder, 'keydown', { key: 'Tab' })
  expect(event.defaultPrevented).toBe(false)
  expect(state.isRecording.value).toBe(false)
  await key(recorder, 'keyup', { key: 'k', code: 'KeyK' })
  expect(output.textContent).toBe('Space')
  expect(update).not.toHaveBeenCalled()
  expect(host.querySelector('[aria-label="取消快捷键录入"]')).not.toBeNull()
})

it('supports an icon-only add entry with a complete accessible name and no removal action', async () => {
  const { host, recorder } = mount('', true)
  expect(recorder.getAttribute('aria-label')).toBe('快捷键：添加快捷键')
  expect(recorder.textContent?.trim()).toBe('')
  recorder.click()
  await nextTick()
  expect(host.querySelector('[aria-label="取消快捷键录入"]')).not.toBeNull()
  expect(host.querySelector('[aria-label^="删除快捷键"]')).toBeNull()
})

it.each([
  { key: 'k', code: 'KeyK', isComposing: true },
  { key: 'Dead' },
  { key: 'Process' },
  { key: 'Unidentified' },
])('ignores composition and unresolved input keys ($key)', async (input) => {
  const { recorder, output, update, state } = mount()
  recorder.click()
  await key(recorder, 'keydown', input)
  await key(recorder, 'keyup', input)
  expect(output.textContent).toBe('Space')
  expect(update).not.toHaveBeenCalled()
  expect(state.isRecording.value).toBe(true)
  await key(recorder, 'keydown', { key: 'j', code: 'KeyJ' })
  await key(recorder, 'keyup', { key: 'j', code: 'KeyJ' })
  expect(output.textContent).toBe('j')
})
