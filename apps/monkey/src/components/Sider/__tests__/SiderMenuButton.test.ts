// @vitest-environment jsdom
import { PopupHost } from '@115master/ui'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, nextTick } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import SiderMenuButton from '../SiderMenuButton'

const mocks = vi.hoisted(() => ({ open: vi.fn() }))

vi.mock('@/components/Preferences', () => ({
  usePreferencesDialog: () => mocks.open,
}))

async function mountButton(path: string) {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/drive', name: 'drive', component: { render: () => null } },
      { path: '/library', name: 'library', component: { render: () => null } },
      { path: '/library/film/:mediaKey', name: 'library-film', component: { render: () => null } },
    ],
  })
  await router.push(path)
  await router.isReady()
  const root = document.createElement('div')
  document.body.append(root)
  const app = createApp({ render: () => h(PopupHost, null, { default: () => h(SiderMenuButton) }) })
  app.use(router)
  app.mount(root)
  await nextTick()
  return {
    root,
    dispose: () => {
      app.unmount()
      root.remove()
    },
  }
}

describe('sider menu button', () => {
  afterEach(() => {
    vi.clearAllMocks()
    document.body.replaceChildren()
  })

  it('opens the library preferences section from library routes', async () => {
    const view = await mountButton('/library')
    view.root.querySelector<HTMLButtonElement>('button[aria-label="偏好设置"]')!.click()
    await nextTick()
    expect(mocks.open).toHaveBeenCalledWith(['library'])
    view.dispose()
  })

  it('opens preferences without a forced section on other routes', async () => {
    const view = await mountButton('/drive')
    view.root.querySelector<HTMLButtonElement>('button[aria-label="偏好设置"]')!.click()
    await nextTick()
    expect(mocks.open).toHaveBeenCalledWith(null)
    view.dispose()
  })
})
