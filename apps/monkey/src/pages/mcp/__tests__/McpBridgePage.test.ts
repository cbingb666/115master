// @vitest-environment jsdom

import { afterEach, expect, it, vi } from 'vitest'
import { createApp, h, nextTick } from 'vue'
import { createMemoryHistory, createRouter, RouterView } from 'vue-router'
import McpBridgePage from '../McpBridgePage'

const { transfer } = vi.hoisted(() => ({ transfer: vi.fn() }))

vi.mock('../sessionBridge', async importOriginal => ({
  ...await importOriginal<typeof import('../sessionBridge')>(),
  transferMcpSession: transfer,
}))

const apps: ReturnType<typeof createApp>[] = []

afterEach(() => apps.splice(0).forEach(app => app.unmount()))

it('先清除地址栏令牌，取消和脚本触发的点击都不发送凭据', async () => {
  const token = 'a'.repeat(43)
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/mcp', component: McpBridgePage }],
  })
  await router.push(`/mcp?port=24680&token=${token}`)
  const app = createApp(() => h(RouterView))
  app.use(router)
  apps.push(app)
  const root = document.createElement('div')
  app.mount(root)

  await vi.waitFor(() => expect(root.textContent).toContain('确认发送凭据'))
  expect(router.currentRoute.value.fullPath).toBe('/mcp')
  expect(root.textContent).not.toContain(token)
  expect(root.textContent).toContain('127.0.0.1:24680')

  const [cancel, confirm] = root.querySelectorAll('button')
  confirm!.click()
  cancel!.click()
  await nextTick()
  expect(root.textContent).toContain('已取消')
  expect(transfer).not.toHaveBeenCalled()

  await router.push(`/mcp?port=24681&token=${'b'.repeat(43)}`)
  await vi.waitFor(() => expect(root.textContent).toContain('127.0.0.1:24681'))
  expect(router.currentRoute.value.fullPath).toBe('/mcp')
  expect(transfer).not.toHaveBeenCalled()

  await router.push(`/mcp?host=192.168.1.10&port=45115&id=${'B'.repeat(22)}&token=${'A'.repeat(43)}`)
  await vi.waitFor(() => expect(root.textContent).toContain('连接局域网 MCP'))
  expect(root.textContent).toContain('192.168.1.10:45115')
  expect(root.textContent).toContain('加密')
  expect(root.textContent).not.toContain('发送到本机服务')
  expect(root.textContent).not.toContain('A'.repeat(43))
  expect(router.currentRoute.value.fullPath).toBe('/mcp')
  expect(transfer).not.toHaveBeenCalled()
})
