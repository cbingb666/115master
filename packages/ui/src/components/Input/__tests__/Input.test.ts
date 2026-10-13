// @vitest-environment jsdom

import type { InputHandle } from '@115master/ui'
import { Input, Textarea } from '@115master/ui'
import { afterEach, expect, it } from 'vitest'
import { createApp, h, nextTick, ref } from 'vue'

const apps: ReturnType<typeof createApp>[] = []

afterEach(() => {
  apps.splice(0).forEach(app => app.unmount())
  document.body.replaceChildren()
})

it('focuses and selects the native field alongside an independent suffix action', async () => {
  const host = document.createElement('div')
  document.body.append(host)
  const control = ref<InputHandle>()
  const value = ref('Find me')
  const app = createApp({
    setup: () => () => h(Input, {
      'ref': control,
      'aria-label': 'Search',
      'aria-describedby': 'hint',
      'aria-invalid': true,
      'modelValue': value.value,
      'onUpdate:modelValue': (next: string | number) => value.value = String(next),
    }, {
      prefix: () => h('span', { 'aria-hidden': true }, '⌕'),
      suffix: () => h('button', { type: 'button', onClick: () => value.value = '' }, 'Clear'),
    }),
  })
  app.mount(host)
  apps.push(app)

  const field = host.querySelector('input')!
  control.value!.focus()
  control.value!.select()
  expect(document.activeElement).toBe(field)
  expect(control.value!.element).toBe(field)
  expect(field.selectionStart).toBe(0)
  expect(field.selectionEnd).toBe(7)
  expect(field.getAttribute('aria-describedby')).toBe('hint')
  expect(field.getAttribute('aria-invalid')).toBe('true')
  host.querySelector('button')!.click()
  await nextTick()
  expect(field.value).toBe('')
})

it('edits a labelled native field and submits its current value with the form', async () => {
  const host = document.createElement('div')
  document.body.append(host)
  const value = ref('Initial')
  const app = createApp({
    setup: () => () => h('form', [
      h('label', { for: 'title' }, 'Title'),
      h(Input, {
        'id': 'title',
        'name': 'title',
        'required': true,
        'maxlength': 40,
        'modelValue': value.value,
        'onUpdate:modelValue': (next: string | number) => value.value = String(next),
      }),
      h('output', value.value),
    ]),
  })
  app.mount(host)
  apps.push(app)

  const field = host.querySelector('input')!
  expect(field.value).toBe('Initial')
  expect(field.labels?.[0]?.textContent).toBe('Title')
  expect(field.required).toBe(true)
  expect(field.maxLength).toBe(40)
  field.value = 'Updated'
  field.dispatchEvent(new Event('input', { bubbles: true }))
  await nextTick()
  expect(host.querySelector('output')?.textContent).toBe('Updated')
  expect(new FormData(host.querySelector('form')!).get('title')).toBe('Updated')
})

it.each([Input, Textarea])('keeps an in-progress composition out of the model until the text is committed ($name)', async (component) => {
  const host = document.createElement('div')
  const value = ref('')
  const app = createApp({
    setup: () => () => h('div', [
      h(component, {
        'aria-label': 'Message',
        'modelValue': value.value,
        'onUpdate:modelValue': (next: string | number) => value.value = String(next),
      }),
      h('output', value.value),
    ]),
  })
  app.mount(host)
  apps.push(app)
  const field = host.querySelector('input, textarea') as HTMLInputElement | HTMLTextAreaElement
  field.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))
  field.value = '中文'
  field.dispatchEvent(new InputEvent('input', { bubbles: true, isComposing: true }))
  await nextTick()
  expect(host.querySelector('output')?.textContent).toBe('')
  field.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '中文' }))
  await nextTick()
  expect(host.querySelector('output')?.textContent).toBe('中文')
})

it('focuses from a decorative prefix without taking focus from suffix actions', () => {
  const host = document.createElement('div')
  document.body.append(host)
  const app = createApp({
    setup: () => () => h(Input, { 'aria-label': 'Search' }, {
      prefix: () => h('span', { 'aria-hidden': true }, 'Search icon'),
      suffix: () => h('button', { type: 'button' }, 'Clear'),
    }),
  })
  app.mount(host)
  apps.push(app)
  const icon = [...host.querySelectorAll('span')].find(node => node.textContent === 'Search icon')!
  icon.click()
  expect(document.activeElement).toBe(host.querySelector('input'))
  const action = host.querySelector('button')!
  action.focus()
  action.click()
  expect(document.activeElement).toBe(action)
})

it.each([Input, Textarea])('updates a model that starts undefined ($name)', async (component) => {
  const host = document.createElement('div')
  const value = ref<string>()
  const app = createApp({
    setup: () => () => h('div', [
      h(component, {
        'aria-label': 'Message',
        'modelValue': value.value,
        'onUpdate:modelValue': (next: string | number) => value.value = String(next),
      }),
      h('output', value.value ?? 'Empty'),
    ]),
  })
  app.mount(host)
  apps.push(app)
  const field = host.querySelector('input, textarea') as HTMLInputElement | HTMLTextAreaElement
  field.value = 'Entered text'
  field.dispatchEvent(new Event('input', { bubbles: true }))
  await nextTick()
  expect(host.querySelector('output')?.textContent).toBe('Entered text')
})
