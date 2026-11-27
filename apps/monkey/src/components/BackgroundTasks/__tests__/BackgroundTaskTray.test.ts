// @vitest-environment jsdom

import type { BackgroundTaskStore } from '@/backgroundTasks'
import { createModalService, ModalHost } from '@115master/ui'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, ref } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import { createBackgroundTaskStore } from '@/backgroundTasks'
import { offlineTasksOpen } from '@/components/OfflineTasks/runtime'

const uploadOpen = ref(false)
vi.mock('@/uploads/runtime', () => ({ uploads: { open: uploadOpen } }))

const media = vi.hoisted(() => ({ compact: false }))

const { default: BackgroundTaskTray } = await import('../BackgroundTaskTray')

const apps: ReturnType<typeof createApp>[] = []

function stubMatchMedia() {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: media.compact && query.includes('width < 40rem'),
    media: query,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
    dispatchEvent: () => true,
  }))
}

async function mountTray(store: BackgroundTaskStore, routePath = '/drive/0') {
  stubMatchMedia()
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { name: 'drive', path: '/drive/:cid?', component: { render: () => null } },
      { name: 'video', path: '/video/:pickCode', component: { render: () => null } },
    ],
  })
  await router.push(routePath)
  await router.isReady()

  const service = createModalService({
    messages: { confirm: '确认', cancel: '取消', inputLabel: '输入', requiredError: '必填' },
    onError: (error) => { throw error },
  })
  const host = document.createElement('div')
  document.body.append(host)
  const app = createApp({
    render: () => h(ModalHost, { service }, {
      default: () => h(BackgroundTaskTray, { store }),
    }),
  })
  app.use(router)
  apps.push(app)
  app.mount(host)
  return { host, router }
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-06-01T00:00:00Z'))
  media.compact = false
  uploadOpen.value = false
  offlineTasksOpen.value = false
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute('open')
  }
})

afterEach(() => {
  apps.splice(0).forEach(app => app.unmount())
  document.body.replaceChildren()
  uploadOpen.value = false
  offlineTasksOpen.value = false
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('backgroundTaskTray', () => {
  it('空闲时不渲染任何节点，有可见任务时显现并渲染 4 种进度形态', async () => {
    const store = createBackgroundTaskStore()
    const { host } = await mountTray(store)
    expect(host.querySelector('[data-background-task-tray]')).toBeNull()

    const percentTask = store.create({
      kind: 'move',
      title: '移动「电影.mp4」',
      initialProgress: { type: 'percent', percent: 68 },
    })
    store.create({
      kind: 'tag',
      title: '添加标签「待看」',
      initialProgress: { type: 'count', completed: 3, total: 10 },
    })
    store.create({
      kind: 'improve',
      title: '提到上级 2 项',
      initialProgress: { type: 'steps', current: 1, steps: ['移动文件到上级目录', '删除原文件夹'] },
    })
    store.create({
      kind: 'delete',
      title: '删除 5 项',
      initialProgress: { type: 'indeterminate' },
    })

    await nextTick()
    expect(host.querySelector('[data-background-task-tray]')).not.toBeNull()
    expect(host.querySelector('[data-tray-summary]')?.textContent).toBe('4 项进行中')
    expect(host.querySelector(`[data-background-task-row="${percentTask.id}"] [data-task-metric]`)?.textContent).toBe('68%')
    expect(host.textContent).toContain('3/10')
    expect(host.textContent).toContain('2/2')
    expect(host.querySelectorAll('[data-task-step="done"]')).toHaveLength(1)
    expect(host.querySelectorAll('[data-task-step="current"]')).toHaveLength(1)
    expect(host.textContent).toContain('已耗时 0s')

    vi.advanceTimersByTime(3000)
    await nextTick()
    expect(host.textContent).toContain('已耗时 3s')
  })

  it('支持展开收起切换、重试防重入、自定义动作与清理已完成', async () => {
    const store = createBackgroundTaskStore()
    const { host } = await mountTray(store)

    let finishRetry!: () => void
    const retry = vi.fn(() => new Promise<void>(resolve => finishRetry = resolve))
    const openAction = vi.fn()

    const t1 = store.create({ kind: 'move', title: '移动失败任务' })
    t1.fail('接口错误', { retry })

    const t2 = store.create({ kind: 'delete', title: '删除完成任务' })
    t2.succeed('已移入回收站', {
      autoDismissMs: 0,
      action: { label: '查看回收站', tone: 'primary', onClick: openAction },
    })

    await nextTick()
    expect(host.querySelector('[data-tray-summary]')?.textContent).toBe('1 项需处理')

    const retryBtn = [...host.querySelectorAll('button')].find(btn => btn.textContent?.trim() === '重试')!
    retryBtn.click()
    retryBtn.click()
    expect(retry).toHaveBeenCalledTimes(1)
    finishRetry()
    await Promise.resolve()
    await nextTick()

    const actionBtn = [...host.querySelectorAll('button')].find(btn => btn.textContent?.trim() === '查看回收站')!
    actionBtn.click()
    expect(openAction).toHaveBeenCalledTimes(1)

    const collapseBtn = host.querySelector<HTMLButtonElement>('button[aria-label="收起后台任务"]')!
    collapseBtn.click()
    await nextTick()
    expect(host.querySelector('[data-background-task-tray]')?.getAttribute('data-tray-mode')).toBe('collapsed')

    const expandBtn = host.querySelector<HTMLButtonElement>('button[aria-label="展开后台任务"]')!
    expandBtn.click()
    await nextTick()
    expect(host.querySelector('[data-background-task-tray]')?.getAttribute('data-tray-mode')).toBe('expanded')

    const clearBtn = [...host.querySelectorAll('button')].find(btn => btn.textContent?.trim() === '清理已完成')!
    clearBtn.click()
    await nextTick()
    expect(host.querySelector('[data-background-task-tray]')).toBeNull()
  })

  it('上传或离线抽屉打开时自动避让，视频页贴近右侧定位', async () => {
    const store = createBackgroundTaskStore()
    store.create({ kind: 'move', title: '移动任务' })
    const { host, router } = await mountTray(store, '/drive/0')
    await nextTick()

    const tray = host.querySelector<HTMLElement>('[data-background-task-tray]')!
    expect(tray.className).toContain('+4.25rem')
    expect(tray.style.display).toBe('')

    uploadOpen.value = true
    await nextTick()
    expect(tray.style.display).toBe('none')

    uploadOpen.value = false
    offlineTasksOpen.value = true
    await nextTick()
    expect(tray.style.display).toBe('none')

    offlineTasksOpen.value = false
    await router.push('/video/abc')
    await nextTick()
    expect(tray.style.display).toBe('')
    expect(tray.className).not.toContain('+4.25rem')
    expect(tray.className).toContain('bottom-[calc(5.5rem+env(safe-area-inset-bottom))]')
  })

  it('紧凑屏展示悬浮胶囊，点击打开底部抽屉', async () => {
    media.compact = true
    const store = createBackgroundTaskStore()
    store.create({ kind: 'move', title: '移动「视频.mp4」', initialProgress: { type: 'percent', percent: 45 } })
    const { host } = await mountTray(store, '/drive/0')
    await nextTick()

    const tray = host.querySelector<HTMLElement>('[data-background-task-tray]')!
    expect(tray.getAttribute('data-tray-mode')).toBe('compact')
    const trigger = host.querySelector<HTMLButtonElement>('button[aria-label="查看后台任务"]')!
    expect(trigger.textContent).toContain('45%')
    trigger.click()
    await nextTick()
    expect(trigger.getAttribute('aria-expanded')).toBe('true')
  })

  it('仅在存在运行中任务时拦截 beforeunload', async () => {
    const store = createBackgroundTaskStore()
    await mountTray(store)

    const idleEvent = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(idleEvent)
    expect(idleEvent.defaultPrevented).toBe(false)

    const task = store.create({ kind: 'delete', title: '删除任务' })
    await nextTick()

    const busyEvent = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(busyEvent)
    expect(busyEvent.defaultPrevented).toBe(true)

    task.succeed('已移入回收站')
    await nextTick()

    const finishedEvent = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(finishedEvent)
    expect(finishedEvent.defaultPrevented).toBe(false)
  })
})
