// @vitest-environment jsdom

import { afterEach, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, ref } from 'vue'
import { useRecordState } from '../../shortcuts.hooks'
import KeyRecorder from '../KeyRecorder.vue'

let app: ReturnType<typeof createApp> | undefined

afterEach(() => {
  app?.unmount()
  document.body.replaceChildren()
})

function mount() {
  const host = document.createElement('div')
  document.body.append(host)
  const value = ref('Space')
  const update = vi.fn((binding: string) => {
    value.value = binding
  })
  const state = useRecordState()
  app = createApp({
    setup: () => () => h('div', [
      h(KeyRecorder, { 'modelValue': value.value, 'onUpdate:modelValue': update, 'recordState': state }),
      h('button', { 'aria-label': '其他控件' }, '其他控件'),
      h('output', value.value || '未绑定'),
    ]),
  })
  app.mount(host)
  const recorder = host.querySelector<HTMLElement>('[role="button"]')!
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

it('preserves the binding when focus leaves without a completed recording', async () => {
  const { recorder, outside, output, update, state } = mount()
  recorder.focus()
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
  await key(recorder, 'keydown', { key: 'k', code: 'KeyK', ctrlKey: true })
  await key(recorder, 'keyup', { key: 'k', code: 'KeyK', ctrlKey: true })
  expect(output.textContent).toBe('Control+k')
  expect(update).toHaveBeenCalledExactlyOnceWith('Control+k')
  expect(state.isRecording.value).toBe(false)
})

it('discards an unfinished key on blur and only clears on explicit removal', async () => {
  const { host, recorder, outside, output, update } = mount()
  recorder.focus()
  await key(recorder, 'keydown', { key: 'k', code: 'KeyK' })
  outside.focus()
  await nextTick()
  expect(output.textContent).toBe('Space')
  expect(update).not.toHaveBeenCalled()
  host.querySelector<HTMLButtonElement>('[aria-label="删除快捷键"]')!.click()
  await nextTick()
  expect(output.textContent).toBe('未绑定')
  expect(update).toHaveBeenCalledExactlyOnceWith('')
})

it('releases shared recording state when unmounted while focused', async () => {
  const { recorder, state } = mount()
  recorder.focus()
  await nextTick()
  app?.unmount()
  app = undefined
  expect(state.isRecording.value).toBe(false)
})
