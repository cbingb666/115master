// @vitest-environment jsdom

import type { PlayerContext } from '@/components/XPlayer/hooks/usePlayerProvide'
import { afterEach, expect, it, vi } from 'vitest'
import { createApp, h } from 'vue'
import { I } from '@/icons'
import FileActionMenu from '../FileActionMenu.vue'
import { groupFileActions } from '../groups'

const apps: ReturnType<typeof createApp>[] = []

afterEach(() => {
  apps.splice(0).forEach(app => app.unmount())
})

it.each([true, false])('文件工具栏按菜单分组显示并复用点击操作，上级可用：%s', (canImprove) => {
  const actions = [
    ['top', '置顶'],
    ['move', '移动'],
    ['improve', '提到上级'],
    ['star', '星标'],
    ['tag', '打标签'],
    ['rename', '重命名'],
    ['download', '下载'],
    ['info', '查看信息'],
    ['delete', '删除'],
  ].map(([id, label]) => ({ id, label, icon: I.MOVE, onAction: vi.fn() }))
  const groups = groupFileActions(actions, canImprove)
  const ctx = {} as PlayerContext
  const host = document.createElement('div')
  const app = createApp({ render: () => h(FileActionMenu, { groups, ctx }) })
  app.mount(host)
  apps.push(app)

  const buttons = [...host.querySelectorAll('button')]
  expect(buttons.map(button => button.getAttribute('aria-label'))).toEqual([
    '星标',
    '打标签',
    '移动',
    '提到上级',
    '重命名',
    '下载',
    '查看信息',
    '删除',
  ])
  const improve = buttons.find(button => button.getAttribute('aria-label') === '提到上级')!
  expect(improve.disabled).toBe(!canImprove)
  if (!canImprove)
    expect(improve.title).toBe('已在根目录')
  buttons.forEach(button => button.click())
  actions.forEach((action) => {
    if (action.id === 'top' || (action.id === 'improve' && !canImprove)) {
      expect(action.onAction).not.toHaveBeenCalled()
      return
    }
    expect(action.onAction).toHaveBeenCalledExactlyOnceWith(ctx)
  })
})
