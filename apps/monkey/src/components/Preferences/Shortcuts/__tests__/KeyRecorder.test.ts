// @vitest-environment jsdom

import { useRecordState } from '@115master/ui'
import { afterEach, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, ref } from 'vue'
import KeyRecorder from '../KeyRecorder'

let app: ReturnType<typeof createApp> | undefined

afterEach(() => {
  app?.unmount()
  document.body.replaceChildren()
})

function mount() {
  const host = document.createElement('div')
  const outside = document.createElement('button')
  document.body.append(host, outside)
  const state = useRecordState()
  const value = ref('')
  const confirm = vi.fn()
  app = createApp({
    render: () => h(KeyRecorder, {
      'modelValue': value.value,
      'feedbackId': 'feedback',
      'recordState': state,
      'onConfirm': confirm,
      'onUpdate:modelValue': candidate => value.value = candidate,
    }),
  })
  app.mount(host)
  const button = host.querySelector('button')!
  button.focus()
  const key = (type: string, init: KeyboardEventInit) => {
    const event = new KeyboardEvent(type, { bubbles: true, cancelable: true, ...init })
    button.dispatchEvent(event)
    return event
  }
  return { button, confirm, key, outside, state, value }
}

it('stages the last released chord and confirms separately with Enter', async () => {
  const { button, confirm, key, state, value } = mount()
  const binding = { key: '/', code: 'Digit7', shiftKey: true }
  expect(key('keydown', binding).defaultPrevented).toBe(true)
  expect(value.value).toBe('')
  key('keyup', binding)
  await nextTick()
  expect(value.value).toBe('Shift+7')
  expect(button.textContent).toContain('7')
  expect(state.isRecording.value).toBe(true)
  expect(confirm).not.toHaveBeenCalled()
  expect(key('keydown', { key: 'Enter', code: 'Enter' }).defaultPrevented).toBe(true)
  expect(confirm).toHaveBeenCalledOnce()
})

it.each([
  { key: 'Dead', code: 'KeyA' },
  { key: 'a', code: 'KeyA', isComposing: true },
  { key: 'a', code: 'KeyA', repeat: true },
  { key: 'Shift', code: 'ShiftLeft', shiftKey: true },
])('ignores unresolved keys, repeat and lone modifiers: %j', (init) => {
  const { key, value } = mount()
  key('keydown', init)
  key('keyup', init)
  expect(value.value).toBe('')
})

it('allows Tab and Escape to reach the dialog and releases recording on blur', () => {
  const { key, outside, state, value } = mount()
  key('keydown', { key: 'v', code: 'KeyV' })
  expect(key('keydown', { key: 'Tab' }).defaultPrevented).toBe(false)
  expect(key('keydown', { key: 'Escape' }).defaultPrevented).toBe(false)
  outside.focus()
  expect(state.isRecording.value).toBe(false)
  expect(value.value).toBe('')
})
