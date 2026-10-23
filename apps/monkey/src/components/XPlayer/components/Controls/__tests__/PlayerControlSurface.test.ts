// @vitest-environment jsdom

import { Button } from '@115master/ui'
import { afterEach, describe, expect, it } from 'vitest'
import { createApp, h } from 'vue'
import PlayerControlSurface from '../PlayerControlSurface'

const apps: ReturnType<typeof createApp>[] = []

afterEach(() => {
  apps.splice(0).forEach(app => app.unmount())
})

describe('playerControlSurface', () => {
  it('preserves the native control and disabled state', () => {
    const host = document.createElement('div')
    const app = createApp({
      setup: () => () => h(
        PlayerControlSurface,
        null,
        {
          default: () => h(Button, {
            variant: 'ghost',
            shape: 'circle',
            disabled: true,
          }, () => '音轨'),
        },
      ),
    })
    app.mount(host)
    apps.push(app)

    const button = host.querySelector('button')

    expect(button?.textContent).toBe('音轨')
    expect(button?.type).toBe('button')
    expect(button?.hasAttribute('disabled')).toBe(true)
  })
})
