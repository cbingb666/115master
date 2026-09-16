// @vitest-environment jsdom

import { afterEach, expect, it, vi } from 'vitest'
import { createApp, h } from 'vue'
import { createMemoryHistory, createRouter, RouterView } from 'vue-router'
import BackButton from '../BackButton.vue'

const apps: ReturnType<typeof createApp>[] = []

afterEach(() => {
  apps.splice(0).forEach(app => app.unmount())
  document.body.replaceChildren()
})

async function mount(cid?: string) {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/video/:pickCode', component: { render: () => h(BackButton, { cid }) } },
      { name: 'drive', path: '/drive/:area?/:cid?', component: { render: () => h('div', '网盘目录') } },
    ],
  })
  await router.push('/video/example')
  await router.isReady()
  const root = document.createElement('div')
  document.body.append(root)
  const app = createApp({ render: () => h(RouterView) })
  app.use(router)
  app.mount(root)
  apps.push(app)
  return { root, router }
}

it('点击返回按钮离开播放器，进入当前视频所在目录', async () => {
  const { root, router } = await mount('42')
  const button = root.querySelector<HTMLButtonElement>('button[aria-label="返回"]')
  expect(button).not.toBeNull()
  button!.click()

  await vi.waitFor(() => {
    expect(router.currentRoute.value.name).toBe('drive')
    expect(router.currentRoute.value.params).toMatchObject({ cid: '42' })
    expect(root.textContent).toBe('网盘目录')
  })
})

it('文件信息未就绪时，点击返回按钮进入网盘根目录', async () => {
  const { root, router } = await mount()
  root.querySelector<HTMLButtonElement>('button[aria-label="返回"]')!.click()

  await vi.waitFor(() => {
    expect(router.currentRoute.value.name).toBe('drive')
    expect(router.currentRoute.value.params).toMatchObject({ cid: '0' })
    expect(root.textContent).toBe('网盘目录')
  })
})
