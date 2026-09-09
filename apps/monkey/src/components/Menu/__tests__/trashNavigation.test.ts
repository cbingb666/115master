// @vitest-environment jsdom

import { expect, it, vi } from 'vitest'
import { createApp, h } from 'vue'
import { createMemoryHistory, createRouter, RouterView } from 'vue-router'
import { routes } from '@/app/routes'
import Menu from '../Menu'

it('用户从侧栏进入回收站，显示独立页面并保持当前入口标记', async () => {
  const history = createMemoryHistory()
  const router = createRouter({
    history,
    routes: createRouter({ history: createMemoryHistory(), routes }).getRoutes().filter(route => route.name).map(route => ({
      path: route.path,
      name: route.name,
      component: {
        render: () => h('h1', route.name === 'trash' ? '回收站列表' : '文件列表'),
      },
    })),
  })
  const root = document.createElement('div')
  document.body.appendChild(root)
  const app = createApp({
    render: () => h('main', [h(Menu), h(RouterView)]),
  })
  app.use(router)
  await router.push('/drive')
  await router.isReady()
  app.mount(root)

  try {
    const link = [...root.querySelectorAll('a')]
      .find(item => item.textContent?.trim() === '回收站')
    expect(link, '侧栏应显示回收站入口').toBeDefined()
    link!.click()

    await vi.waitFor(() => {
      expect(history.location).toBe('/drive/trash')
      expect(root.querySelector('h1')?.textContent).toBe('回收站列表')
      expect(link?.getAttribute('aria-current')).toBe('page')
      expect([...root.querySelectorAll('a[aria-current="page"]')]
        .map(item => item.textContent?.trim())).toEqual(['回收站'])
    })
  }
  finally {
    app.unmount()
    root.remove()
  }
})
