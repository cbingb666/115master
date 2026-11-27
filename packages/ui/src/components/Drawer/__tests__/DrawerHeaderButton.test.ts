import { describe, expect, it } from 'vitest'
import { createSSRApp, h } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { DrawerBackButton } from '../DrawerBackButton'
import { DrawerCloseButton } from '../DrawerCloseButton'

function render(component: typeof DrawerBackButton | typeof DrawerCloseButton, props?: Record<string, unknown>, slot?: () => unknown) {
  const app = createSSRApp({
    render: () => h(component, props, slot ? { default: slot } : undefined),
  })
  return renderToString(app)
}

describe('drawer header action buttons', () => {
  it.each([
    ['DrawerBackButton', DrawerBackButton],
    ['DrawerCloseButton', DrawerCloseButton],
  ] as const)('%s requires an accessible label when using the hidden icon', async (name, Component) => {
    await expect(render(Component)).rejects.toThrow(`${name} requires an accessible label.`)
    await expect(render(Component, { label: '   ' })).rejects.toThrow(`${name} requires an accessible label.`)
    await expect(render(Component, undefined, () => h('span', { 'aria-hidden': 'true' }, '×'))).rejects.toThrow(`${name} requires an accessible label.`)
  })

  it('accepts label, aria-label, aria-labelledby, or visible slot text', async () => {
    expect(await render(DrawerCloseButton, { label: '关闭' })).toContain('aria-label="关闭"')
    expect(await render(DrawerBackButton, { 'aria-label': '返回' })).toContain('aria-label="返回"')
    expect(await render(DrawerCloseButton, { 'aria-labelledby': 'close-id' })).toContain('aria-labelledby="close-id"')
    expect((await render(DrawerCloseButton, undefined, () => '关闭')).replace(/<!--[\s\S]*?-->/g, '')).toContain('>关闭</button>')
  })
})
