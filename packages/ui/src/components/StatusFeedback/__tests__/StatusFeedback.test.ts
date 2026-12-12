// @vitest-environment jsdom

import type { VNodeChild } from 'vue'
import type { StatusFeedbackProps } from '../StatusFeedback'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp, h } from 'vue'
import { Empty } from '../../Empty/Empty'
import { StatusFeedback } from '../StatusFeedback'

const apps: ReturnType<typeof createApp>[] = []

function mount(
  props: StatusFeedbackProps & Record<string, unknown>,
  slots?: {
    icon?: () => VNodeChild
    actions?: () => VNodeChild
    detail?: () => VNodeChild
  },
) {
  const host = document.createElement('div')
  const app = createApp({
    setup: () => () => h(StatusFeedback, props, slots),
  })
  app.mount(host)
  apps.push(app)
  return host.firstElementChild as HTMLElement
}

afterEach(() => {
  apps.splice(0).forEach(app => app.unmount())
})

describe('statusFeedback', () => {
  it('defaults to panel layout with semantic status, description and padding', () => {
    const root = mount({
      status: 'error',
      message: 'Failed to load files',
      description: 'Please retry shortly',
    })

    expect(root.hasAttribute('data-ui-status-feedback')).toBe(true)
    expect(root.dataset.status).toBe('error')
    expect(root.dataset.layout).toBe('panel')
    expect(root.getAttribute('role')).toBe('alert')
    expect(root.classList).toContain('py-6')
    expect(root.querySelector('[data-ui-status-feedback-message]')?.textContent).toBe('Failed to load files')
    expect(root.querySelector('[data-ui-status-feedback-description]')?.textContent).toBe('Please retry shortly')
  })

  it('uses primary button for retry and subtle link for detail when combined', () => {
    const onRetry = vi.fn()
    const onDetail = vi.fn()
    const root = mount({
      status: 'error',
      layout: 'page',
      message: 'Failed to load',
      retryLabel: 'Retry',
      onRetry,
      detailLabel: 'Details',
      onDetail,
    })

    const buttons = [...root.querySelectorAll('button')]
    expect(buttons.map(button => button.textContent?.trim())).toEqual(['Retry', 'Details'])
    expect(buttons[0]!.classList).toContain('btn-primary')
    expect(buttons[0]!.classList).not.toContain('btn-error')
    expect(buttons[1]!.classList).toContain('btn-link')
    expect(buttons[1]!.classList).toContain('ui-text-muted')

    buttons[0]!.click()
    buttons[1]!.click()
    expect(onRetry).toHaveBeenCalledTimes(1)
    expect(onDetail).toHaveBeenCalledTimes(1)
  })

  it('renders detail as soft neutral button when no primary action exists', () => {
    const root = mount({
      status: 'error',
      layout: 'panel',
      message: 'Failed to load',
      detailLabel: 'View error',
      onDetail: () => {},
    })

    const button = root.querySelector('button')!
    expect(button.classList).toContain('btn-soft')
    expect(button.classList).not.toContain('btn-error')
  })

  it('supports custom actions and detail slots alongside layout scaling', () => {
    const root = mount(
      {
        status: 'error',
        layout: 'compact',
        padded: false,
        message: 'Failed',
      },
      {
        actions: () => h('button', { 'type': 'button', 'data-custom-action': '' }, 'Custom'),
        detail: () => h('details', { 'data-custom-detail': '' }, 'Stack'),
      },
    )

    expect(root.dataset.layout).toBe('compact')
    expect(root.classList).not.toContain('py-3')
    expect(root.querySelector('[data-custom-action]')?.textContent).toBe('Custom')
    expect(root.querySelector('[data-custom-detail]')?.textContent).toBe('Stack')
  })

  it.each([
    { layout: 'page', padding: 'py-8', title: 'text-base', description: 'text-sm' },
    { layout: 'panel', padding: 'py-6', title: 'text-sm', description: 'text-xs' },
    { layout: 'compact', padding: 'py-3', title: 'text-xs', description: 'text-xs' },
  ] as const)('shares identical $layout padding and typography scale with Empty', ({ layout, padding, title, description }) => {
    const statusRoot = mount({ status: 'error', layout, message: 'Error title', description: 'Error desc' })
    const host = document.createElement('div')
    const emptyApp = createApp({
      setup: () => () => h(Empty, { layout, title: 'Empty title', description: 'Empty desc' }),
    })
    emptyApp.mount(host)
    apps.push(emptyApp)
    const emptyRoot = host.firstElementChild as HTMLElement

    expect(statusRoot.classList).toContain(padding)
    expect(emptyRoot.classList).toContain(padding)
    expect(statusRoot.querySelector('[data-ui-status-feedback-message]')?.classList).toContain(title)
    expect(emptyRoot.querySelectorAll('p')[0]?.classList).toContain(title)
    expect(statusRoot.querySelector('[data-ui-status-feedback-description]')?.classList).toContain(description)
    expect(emptyRoot.querySelectorAll('p')[1]?.classList).toContain(description)
  })
})

it('shows technical details inline as selectable text', () => {
  const root = mount({ status: 'error', message: 'Failed', detailLabel: 'Details', detailText: 'details <tag>' })
  const details = root.querySelector('details')!
  expect(details.open).toBe(false)
  details.querySelector('summary')!.click()
  expect(details.open).toBe(true)
  expect(details.querySelector('pre')?.textContent).toBe('details <tag>')
})
