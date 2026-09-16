// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp, h } from 'vue'
import Icon from '../icon'
import { I } from '../registry'

const apps: ReturnType<typeof createApp>[] = []

function isDiagonal(data: string) {
  return [...data.matchAll(/l(-?[\d.]+)[ ,](-?[\d.]+)/gi)].some((match) => {
    const x = Number(match[1])
    const y = Number(match[2])
    return x * y < 0 && Math.abs(Math.abs(x) - Math.abs(y)) < 0.001
  })
}

afterEach(() => {
  apps.splice(0).forEach(app => app.unmount())
})

describe('top icon', () => {
  it('renders the outline and solid pins at a 45 degree angle', async () => {
    const host = document.createElement('div')
    const app = createApp({
      setup: () => () => h('div', [
        h(Icon, { name: I.TOP }),
        h(Icon, { name: I.TOP_SOLID }),
      ]),
    })
    app.mount(host)
    apps.push(app)

    await vi.waitFor(() => expect(host.querySelectorAll('svg')).toHaveLength(2))
    const paths = [...host.querySelectorAll('svg')]
      .map(icon => icon.querySelector('path')?.getAttribute('d') ?? '')

    expect(paths.every(isDiagonal)).toBe(true)
  })
})
