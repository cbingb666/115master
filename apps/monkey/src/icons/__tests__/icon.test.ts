// @vitest-environment jsdom
import { addIcon } from '@iconify/vue'
import { expect, it } from 'vitest'
import { createApp, h, nextTick, shallowRef } from 'vue'
import Icon from '../icon'
import { I } from '../registry'

it('已加载的图标在首次挂载时就有图形，换图时同步更新', async () => {
  addIcon(I.STAR_FILL, { body: '<path d="M0 0L8 8Z"/>' })
  addIcon(I.STAR, { body: '<circle r="4"/>' })
  const name = shallowRef<typeof I.STAR_FILL | typeof I.STAR>(I.STAR_FILL)
  const root = document.createElement('div')
  const app = createApp(() => h(Icon, { name: name.value }))
  app.mount(root)
  try {
    expect(root.querySelector('svg path')?.getAttribute('d')).toBe('M0 0L8 8Z')
    name.value = I.STAR
    await nextTick()
    expect(root.querySelector('svg circle')?.getAttribute('r')).toBe('4')
    expect(root.querySelector('svg path')).toBeNull()
  }
  finally {
    app.unmount()
  }
})
