// @vitest-environment jsdom

import { afterEach, describe, expect, it } from 'vitest'
import { createApp, h, nextTick } from 'vue'
import { userSettings } from '@/utils/userSettings'
import ThemeToggle from '..'

const apps: ReturnType<typeof createApp>[] = []

afterEach(() => {
  apps.splice(0).forEach(app => app.unmount())
  document.body.replaceChildren()
  userSettings.value.theme = 'system'
})

function mount(count = 1) {
  const host = document.createElement('div')
  document.body.append(host)
  const app = createApp({ render: () => h('div', Array.from({ length: count }, () => h(ThemeToggle))) })
  app.mount(host)
  apps.push(app)
  return host
}

function selectors(host: HTMLElement) {
  const controls = [...host.querySelectorAll<HTMLSelectElement>('select[aria-label="主题"]')]
  expect(controls.length).toBeGreaterThan(0)
  return controls
}

describe('theme toggle', () => {
  it('reads the current saved mode whenever a control is mounted', () => {
    userSettings.value.theme = 'dark'

    const [control] = selectors(mount())
    expect([...control.options].map(option => option.textContent)).toEqual(['跟随系统', '浅色', '深色'])
    expect(control.value).toBe('dark')
    expect(control.selectedOptions[0].textContent).toBe('深色')
  })

  it('updates every mounted control when the saved theme changes elsewhere', async () => {
    const [first, second] = selectors(mount(2))

    userSettings.value.theme = 'light'
    await nextTick()

    expect(first.value).toBe('light')
    expect(second.value).toBe('light')
  })

  it('saves a selection and updates every other native selector', async () => {
    const [first, second] = selectors(mount(2))
    first.value = 'dark'
    first.dispatchEvent(new Event('change', { bubbles: true }))
    await nextTick()

    expect(userSettings.value.theme).toBe('dark')
    expect(first.value).toBe('dark')
    expect(second.value).toBe('dark')
  })
})
