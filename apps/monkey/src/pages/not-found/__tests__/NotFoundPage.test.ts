// @vitest-environment jsdom

import type { HistoryState } from 'vue-router'
import { afterEach, expect, it, vi } from 'vitest'
import { createApp, h, nextTick } from 'vue'
import { createMemoryHistory, createRouter, RouterView } from 'vue-router'
import NotFoundPage from '../NotFoundPage'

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
  document.title = ''
})

async function mountNotFound(fullPath = '/library/unknown-page', state?: HistoryState) {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { name: 'drive', path: '/drive/:area?/:cid?', component: { render: () => null } },
      { name: 'not-found', path: '/:pathMatch(.*)*', component: NotFoundPage },
    ],
  })
  await router.push(state ? { path: fullPath, state } : fullPath)
  const root = document.createElement('div')
  document.body.append(root)
  const app = createApp(() => h(RouterView))
  app.use(router)
  app.mount(root)
  apps.push(app)
  await nextTick()
  return { router, root }
}

it('renders the standalone empty page, preserves the address and focuses the heading', async () => {
  const { root } = await mountNotFound()

  expect(document.title).toBe('页面不存在 · 115Master')
  const empty = root.querySelector('[data-ui-empty][data-layout="page"]')
  const heading = root.querySelector('h1')
  const capsule = root.querySelector('code')
  expect(empty).not.toBeNull()
  expect(empty?.querySelector('[data-icon="ion:compass-outline"]')).not.toBeNull()
  expect(heading?.textContent).toBe('这个地址没有页面')
  expect(heading?.getAttribute('tabindex')).toBe('-1')
  expect(document.activeElement).toBe(heading)
  expect(root.textContent).toContain('可能是链接写错了，或者来自旧版本。')
  expect(capsule?.textContent).toBe('#/library/unknown-page')
  expect(capsule?.getAttribute('title')).toBe('#/library/unknown-page')
  expect(root.textContent).toContain('回到全部文件')
  expect(root.textContent).not.toContain('返回上一页')
})

it('elides long addresses in the middle while keeping the full title', async () => {
  const path = '/drive/0/files/9138?from=bookmark&tab=all&sort=name&page=3'
  const { root } = await mountNotFound(path)

  const capsule = root.querySelector('code')
  expect(capsule?.textContent).toBe('#/drive/0/files/9138?from…rt=name&page=3')
  expect(capsule?.textContent).toHaveLength(40)
  expect(capsule?.getAttribute('title')).toBe(`#${path}`)
})

it('replaces the current entry with all files from the primary action', async () => {
  const { router, root } = await mountNotFound('/video/')
  expect(root.querySelector('code')?.textContent).toBe('#/video/')

  const primary = [...root.querySelectorAll('button')].find(button => button.textContent === '回到全部文件')
  primary!.click()
  await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('drive'))
  expect(router.currentRoute.value.fullPath).toBe('/drive/0')
})

it('shows the back action only when the history entry has a previous page', async () => {
  const { router, root } = await mountNotFound('/library/unknown-page', { back: '/drive/0' })

  const back = [...root.querySelectorAll('button')].find(button => button.textContent === '返回上一页')
  expect(back).toBeDefined()
  const spy = vi.spyOn(router, 'back').mockImplementation(() => {})
  back!.click()
  expect(spy).toHaveBeenCalledOnce()
})
