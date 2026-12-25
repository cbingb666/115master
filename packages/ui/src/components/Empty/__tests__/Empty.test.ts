// @vitest-environment jsdom

import type { VNodeChild } from 'vue'
import type { EmptyProps } from '../Empty'
import { afterEach, describe, expect, it } from 'vitest'
import { createApp, h } from 'vue'
import { Empty } from '../Empty'

const apps: ReturnType<typeof createApp>[] = []

function mount(
  props: EmptyProps & Record<string, unknown>,
  slots?: {
    icon?: () => VNodeChild
    title?: () => VNodeChild
    default?: () => VNodeChild
    actions?: () => VNodeChild
  },
) {
  const host = document.createElement('div')
  const app = createApp({
    setup: () => () => h(Empty, props, slots),
  })
  app.mount(host)
  apps.push(app)
  return host.firstElementChild as HTMLElement
}

afterEach(() => {
  apps.splice(0).forEach(app => app.unmount())
})

describe('empty', () => {
  it('groups title and description, renders actions and forwards root attributes', () => {
    const root = mount(
      { title: 'No files', description: 'Drop files here', class: 'min-h-40', role: 'status' },
      { actions: () => h('button', 'Upload') },
    )
    const text = root.querySelectorAll('p')

    expect(root.hasAttribute('data-ui-empty')).toBe(true)
    expect(root.dataset.layout).toBe('panel')
    expect(root.classList).toContain('min-h-40')
    expect(root.getAttribute('role')).toBe('status')
    expect([...text].map(p => p.textContent)).toEqual(['No files', 'Drop files here'])
    expect(text[0]!.parentElement).toBe(text[1]!.parentElement)
    expect(root.querySelector('button')?.textContent).toBe('Upload')
  })

  it('omits the description when absent', () => {
    expect(mount({ title: 'No files' }).querySelectorAll('p')).toHaveLength(1)
  })

  it('renders a decorative default outline sized by layout', () => {
    const page = mount({ layout: 'page', title: 'Empty' }).querySelector('[aria-hidden="true"]')
    const panel = mount({ title: 'Empty' }).querySelector('[aria-hidden="true"]')

    expect(page?.classList).toContain('size-10')
    expect(page?.querySelector('svg')).not.toBeNull()
    expect(panel?.classList).toContain('size-8')
  })

  it('renders custom icons as decorative content', () => {
    const icon = mount({ title: 'No matches' }, { icon: () => h('svg', { 'data-custom-icon': '' }) })
      .querySelector('[data-custom-icon]')

    expect(icon?.closest('[aria-hidden="true"]')).not.toBeNull()
  })

  it('lets callers provide a heading and details between the copy and actions', () => {
    const root = mount(
      { layout: 'page', title: 'No route', description: 'Check the address' },
      {
        title: () => h('h1', { tabindex: -1 }, 'No route'),
        default: () => h('code', { 'data-detail': '' }, '#/missing'),
        actions: () => h('button', 'Go home'),
      },
    )

    const heading = root.querySelector('h1')
    const detail = root.querySelector('[data-detail]')
    const button = root.querySelector('button')

    expect(heading?.textContent).toBe('No route')
    expect(heading?.getAttribute('tabindex')).toBe('-1')
    expect(detail?.textContent).toBe('#/missing')
    expect(root.querySelectorAll('p')).toHaveLength(1)
    expect(heading!.compareDocumentPosition(detail!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(detail!.compareDocumentPosition(button!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('keeps compact layouts icon-free while preserving text and actions', () => {
    const root = mount(
      { layout: 'compact', title: 'No matches', description: 'Try another keyword' },
      { icon: () => h('svg', { 'data-custom-icon': '' }), actions: () => h('button', 'Edit') },
    )

    expect(root.querySelector('[aria-hidden="true"]')).toBeNull()
    expect(root.textContent).toContain('Try another keyword')
    expect(root.querySelector('button')).not.toBeNull()
  })
})
