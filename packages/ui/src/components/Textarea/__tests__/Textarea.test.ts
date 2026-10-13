// @vitest-environment jsdom

import type { TextareaHandle } from '@115master/ui'
import { Textarea } from '@115master/ui'
import { afterEach, expect, it } from 'vitest'
import { createApp, h, nextTick, ref } from 'vue'

const apps: ReturnType<typeof createApp>[] = []

afterEach(() => {
  apps.splice(0).forEach(app => app.unmount())
  document.body.replaceChildren()
})

it('edits multiline text through native events and exposes the real control for focus', async () => {
  const host = document.createElement('div')
  document.body.append(host)
  const control = ref<TextareaHandle>()
  const value = ref('First line')
  const app = createApp({
    setup: () => () => h('form', [
      h(Textarea, {
        'ref': control,
        'aria-label': 'Notes',
        'name': 'notes',
        'rows': 5,
        'maxlength': 100,
        'required': true,
        'value': value.value,
        'onInput': (event: Event) => value.value = (event.currentTarget as HTMLTextAreaElement).value,
      }),
      h('output', value.value),
    ]),
  })
  app.mount(host)
  apps.push(app)
  const field = host.querySelector('textarea')!
  expect(field.value).toBe('First line')
  expect(field.rows).toBe(5)
  expect(field.maxLength).toBe(100)
  expect(field.required).toBe(true)
  control.value!.focus()
  control.value!.select()
  expect(document.activeElement).toBe(field)
  expect(control.value!.element).toBe(field)
  expect(field.selectionEnd).toBe(10)
  field.value = 'First line\nSecond line'
  field.dispatchEvent(new Event('input', { bubbles: true }))
  await nextTick()
  expect(host.querySelector('output')?.textContent).toBe('First line\nSecond line')
  expect(new FormData(host.querySelector('form')!).get('notes')).toBe('First line\nSecond line')
})
