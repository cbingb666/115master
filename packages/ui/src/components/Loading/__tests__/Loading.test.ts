// @vitest-environment jsdom

import type { LoadingProps } from '../Loading'
import { afterEach, describe, expect, it } from 'vitest'
import { createApp, h } from 'vue'
import { Loading } from '../Loading'

const apps: ReturnType<typeof createApp>[] = []

function mount(props: LoadingProps & Record<string, unknown> = {}) {
  const host = document.createElement('div')
  const app = createApp({
    setup: () => () => h(Loading, props),
  })
  app.mount(host)
  apps.push(app)
  return host.firstElementChild as HTMLElement
}

afterEach(() => {
  apps.splice(0).forEach(app => app.unmount())
})

describe('loading', () => {
  it('announces a spinner with its visible label', () => {
    const root = mount({ label: 'Loading files' })

    expect(root.getAttribute('role')).toBe('status')
    expect(root.getAttribute('aria-live')).toBe('polite')
    expect(root.hasAttribute('aria-label')).toBe(false)
    expect(root.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true')
    expect(root.textContent).toBe('Loading files')
  })

  it('names a spinner through aria-label when its label is hidden', () => {
    const root = mount({ label: 'Saving', labelHidden: true })

    expect(root.getAttribute('aria-label')).toBe('Saving')
    expect(root.textContent).toBe('')
  })

  it('omits aria-label for blank hidden labels and preserves caller aria-label', () => {
    const blank = mount({ label: '   ', labelHidden: true })
    const custom = mount({ 'aria-label': 'Syncing folder' })

    expect(blank.hasAttribute('aria-label')).toBe(false)
    expect(custom.getAttribute('aria-label')).toBe('Syncing folder')
  })

  it('exposes layout and tone only on spinner indicators', () => {
    const spinner = mount({ layout: 'stack', tone: 'neutral', label: 'Loading' })
    const text = mount({ variant: 'text', layout: 'stack', tone: 'neutral', label: 'Loading' })

    expect(spinner.getAttribute('data-layout')).toBe('stack')
    expect(spinner.getAttribute('data-tone')).toBe('neutral')
    expect(text.hasAttribute('data-layout')).toBe(false)
    expect(text.hasAttribute('data-tone')).toBe(false)
  })

  it('omits live-region attributes when announce is false while keeping visible text readable', () => {
    const labeled = mount({ label: 'Refreshing', announce: false })
    const iconOnly = mount({ announce: false })

    expect(labeled.hasAttribute('role')).toBe(false)
    expect(labeled.hasAttribute('aria-live')).toBe(false)
    expect(labeled.hasAttribute('aria-hidden')).toBe(false)
    expect(labeled.textContent).toBe('Refreshing')

    expect(iconOnly.hasAttribute('role')).toBe(false)
    expect(iconOnly.hasAttribute('aria-live')).toBe(false)
    expect(iconOnly.getAttribute('aria-hidden')).toBe('true')
  })

  it('renders shimmer text with the label as readable content', () => {
    const root = mount({ variant: 'text', label: 'Generating preview', labelHidden: true })

    expect(root.getAttribute('data-variant')).toBe('text')
    expect(root.getAttribute('role')).toBe('status')
    expect(root.hasAttribute('aria-label')).toBe(false)
    expect(root.querySelector('svg')).toBeNull()
    expect(root.textContent).toBe('Generating preview')
  })

  it('requires a label for shimmer text', () => {
    expect(() => mount({ variant: 'text' })).toThrow('Loading requires label when variant is "text".')
    expect(() => mount({ variant: 'text', label: '  ' })).toThrow('Loading requires label when variant is "text".')
  })

  it('forwards root attributes and merges caller classes', () => {
    const root = mount({ 'label': 'Loading', 'class': 'mt-4', 'data-testid': 'loader' })

    expect(root.getAttribute('data-testid')).toBe('loader')
    expect(root.classList).toContain('mt-4')
    expect(root.classList).toContain('ui-loading')
  })
})
