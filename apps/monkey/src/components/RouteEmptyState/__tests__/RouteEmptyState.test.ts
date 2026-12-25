// @vitest-environment jsdom

import { afterEach, expect, it, vi } from 'vitest'
import { createApp, h, nextTick } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import { I } from '@/icons'
import RouteEmptyState from '../RouteEmptyState'

vi.mock('@/icons', async (importOriginal) => {
  const { defineComponent, h: createElement } = await import('vue')
  const original = await importOriginal<typeof import('@/icons')>()
  return {
    ...original,
    Icon: defineComponent({
      props: { name: String },
      setup: props => () => createElement('span', { 'data-icon': props.name }),
    }),
  }
})

const apps: ReturnType<typeof createApp>[] = []

afterEach(() => {
  apps.splice(0).forEach(app => app.unmount())
  document.body.replaceChildren()
})

async function mountState(path?: string) {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/:pathMatch(.*)*', component: { render: () => null } }],
  })
  await router.push('/library/film/missing')
  const onPrimary = vi.fn()
  const root = document.createElement('div')
  document.body.append(root)
  const app = createApp(() => h(RouteEmptyState, {
    icon: I.MEDIA_LIBRARY,
    title: '这部影片不在影库里',
    description: '链接里的记录可能已移出影库，或者还在匹配中。',
    path,
    primaryLabel: '返回影库',
    onPrimary,
  }))
  app.use(router)
  app.mount(root)
  apps.push(app)
  await nextTick()
  return { root, onPrimary, router }
}

it('reuses the page empty block without a path capsule or back action', async () => {
  const { root, onPrimary, router } = await mountState()
  const heading = root.querySelector('h1')

  expect(root.querySelector('[data-ui-empty][data-layout="page"]')).not.toBeNull()
  expect(root.querySelector('[data-icon="custom:media-library"]')).not.toBeNull()
  expect(heading?.textContent).toBe('这部影片不在影库里')
  expect(root.textContent).toContain('链接里的记录可能已移出影库，或者还在匹配中。')
  expect(root.querySelector('code')).toBeNull()
  expect(root.textContent).not.toContain('返回上一页')
  expect(document.activeElement).toBe(heading)

  root.querySelector('button')!.click()
  expect(onPrimary).toHaveBeenCalledOnce()
  expect(router.currentRoute.value.fullPath).toBe('/library/film/missing')
})

it('renders the path capsule only when a path is provided', async () => {
  const { root } = await mountState('#/library/unknown-page')

  const capsule = root.querySelector('code')
  expect(capsule?.textContent).toBe('#/library/unknown-page')
  expect(capsule?.getAttribute('title')).toBe('#/library/unknown-page')
})
