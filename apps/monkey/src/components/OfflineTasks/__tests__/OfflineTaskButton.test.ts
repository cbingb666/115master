// @vitest-environment jsdom

import { PopupHost } from '@115master/ui'
import { afterEach, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, ref } from 'vue'
import OfflineTaskButton from '../OfflineTaskButton'

let app: ReturnType<typeof createApp> | undefined

afterEach(() => {
  app?.unmount()
  app = undefined
  document.body.replaceChildren()
})

function mountButton(initialCount = 0, player = false) {
  const activeCount = ref(initialCount)
  const onOpen = vi.fn()
  const root = document.createElement('div')
  document.body.append(root)
  app = createApp({
    render: () => h(PopupHost, null, {
      default: () => h(OfflineTaskButton, { activeCount: activeCount.value, player, onOpen }),
    }),
  })
  app.mount(root)
  return { root, activeCount, onOpen }
}

it('shows an in-progress badge only when activeCount > 0 and caps at 99+', async () => {
  const { root, activeCount, onOpen } = mountButton(0)
  const button = root.querySelector<HTMLButtonElement>('button[aria-label="打开离线任务"]')!
  expect(button.hasAttribute('data-offline-task-button')).toBe(true)
  expect(button.querySelector('[data-task-badge]')).toBeNull()

  activeCount.value = 3
  await nextTick()
  const badge = button.querySelector<HTMLElement>('[data-task-badge]')
  expect(badge?.textContent).toBe('3')
  expect(badge?.classList.contains('badge-primary')).toBe(true)

  activeCount.value = 120
  await nextTick()
  expect(button.querySelector('[data-task-badge]')?.textContent).toBe('99+')

  activeCount.value = -2
  await nextTick()
  expect(button.querySelector('[data-task-badge]')).toBeNull()

  button.click()
  expect(onOpen).toHaveBeenCalledOnce()
})

it('uses player badge sizing and styling in player mode', () => {
  const { root } = mountButton(5, true)
  const badge = root.querySelector<HTMLElement>('[data-task-badge]')
  expect(badge?.textContent).toBe('5')
  expect(badge?.classList.contains('badge-xs')).toBe(true)
  expect(badge?.classList.contains('badge-primary')).toBe(false)
})
