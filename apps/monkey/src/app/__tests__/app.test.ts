// @vitest-environment jsdom

import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createApp, nextTick, reactive } from 'vue'

const mocks = vi.hoisted(() => ({
  route: { name: 'drive', fullPath: '/drive/0' },
  load: vi.fn(),
  pending: vi.fn(),
  screen: { ready: true, busy: false },
  historySync: { start: vi.fn(), stop: vi.fn() },
}))
mocks.route = reactive(mocks.route)
mocks.screen = reactive(mocks.screen)
vi.mock('@/components/Releases/releases', () => ({ loadCurrentRelease: mocks.load }))
vi.mock('@/components/Releases/version', () => ({ pendingUpdate: mocks.pending }))
vi.mock('@/components/Releases/UpdateDialog', async () => {
  const { h } = await import('vue')
  return { UpdateDialog: () => h('div', { role: 'dialog' }, '本次更新') }
})

vi.mock('vite-plugin-monkey/dist/client', () => ({
  GM_info: {
    script: {
      name: '115Master-dev-test',
    },
  },
}))

vi.mock('@115master/ui', async () => {
  const { defineComponent, h } = await import('vue')
  const Host = defineComponent({
    inheritAttrs: false,
    setup: (_, { slots }) => () => slots.default?.(),
  })

  return {
    DndRoot: Host,
    ModalHost: Host,
    ToastHost: Host,
    Modal: defineComponent({
      props: { open: Boolean, label: String },
      setup: props => () => props.open ? h('div', { role: 'dialog' }, props.label) : null,
    }),
    useModalMonitor: () => ({ active: { get value() { return mocks.screen.busy } } }),
    useReducedMotion: () => ({ value: true }),
    PopupHost: Host,
    Watermark: defineComponent({
      props: {
        content: {
          type: String,
          required: true,
        },
        opacity: {
          type: Number,
          default: 0.18,
        },
      },
      setup: (props, { slots }) => () => h(
        'div',
        {
          'data-watermark-content': props.content,
          'data-watermark-opacity': props.opacity,
        },
        slots.default?.(),
      ),
    }),
  }
})

vi.mock('@/app/DriveHistoryHost', async () => {
  const { defineComponent } = await import('vue')
  const { useSpaceReady } = await import('../spaceReady')
  return {
    default: defineComponent({
      setup() {
        useSpaceReady(() => mocks.screen.ready)
        return () => null
      },
    }),
  }
})
vi.mock('@/pages/video/data/historySync', () => ({
  startPendingHistoryBootSync: () => {
    mocks.historySync.start()
    return mocks.historySync.stop
  },
}))

vi.mock('@/app/modal', () => ({ appModal: {} }))
vi.mock('@/components', async () => {
  const { defineComponent } = await import('vue')
  const { SponsorDialog } = await import('@/components/Sponsor')
  return {
    GlobalSearchDialog: defineComponent({ setup: () => () => null }),
    SponsorDialog,
  }
})
vi.mock('@/components/Preferences', async () => {
  const { defineComponent } = await import('vue')
  return {
    PreferencesDialog: defineComponent({ setup: () => () => null }),
  }
})
// This suite isolates the application shell's watermark from feature hosts.
vi.mock('@/app/TaskEntryDock', async () => {
  const { defineComponent, h } = await import('vue')
  return { default: defineComponent({ setup: () => () => h('div', { 'data-task-entry-dock': '' }) }) }
})
vi.mock('@/components/Uploads/UploadHost', async () => {
  const { defineComponent, h } = await import('vue')
  return { default: defineComponent({ setup: () => () => h('div', { 'data-upload-host': '' }) }) }
})
vi.mock('@/components/OfflineTasks/OfflineTaskHost', async () => {
  const { defineComponent, h } = await import('vue')
  return { default: defineComponent({ setup: () => () => h('div', { 'data-offline-task-host': '' }) }) }
})
vi.mock('@/components/BackgroundTasks/BackgroundTaskTray', async () => {
  const { defineComponent, h } = await import('vue')
  return { default: defineComponent({ setup: () => () => h('div', { 'data-background-task-tray': '' }) }) }
})
vi.mock('@/utils/logger', () => ({ appLogger: { error: vi.fn() } }))
vi.mock('vue-router', async () => {
  const { defineComponent } = await import('vue')
  return {
    RouterView: defineComponent({ setup: () => () => null }),
    useRoute: () => mocks.route,
  }
})

const { default: App } = await import('../app')
const apps: ReturnType<typeof createApp>[] = []

beforeEach(() => {
  vi.spyOn(document, 'hasFocus').mockReturnValue(true)
  vi.stubGlobal('requestIdleCallback', (run: () => void) => run())
  Object.defineProperty(navigator, 'locks', {
    configurable: true,
    value: { request: (_name: string, _options: unknown, callback: (lock: object) => Promise<void>) => callback({}) },
  })
  localStorage.setItem('115master_first_session', '1')
  sessionStorage.removeItem('115master_first_session')
  mocks.pending.mockReturnValue(false)
  mocks.load.mockReset()
  mocks.historySync.start.mockReset()
  mocks.historySync.stop.mockReset()
})

afterEach(() => {
  localStorage.removeItem('115master_first_session')
  sessionStorage.removeItem('115master_first_session')
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  Reflect.deleteProperty(navigator, 'locks')
  mocks.screen.ready = true
  mocks.screen.busy = false
  mocks.route.fullPath = '/drive/0'
  apps.splice(0).forEach(app => app.unmount())
  mocks.route.name = 'drive'
})

function mountShell() {
  const host = document.createElement('div')
  const app = createApp(App)
  app.mount(host)
  apps.push(app)
  return () => host.querySelector('[role="dialog"]')?.textContent
}

it('skips sponsorship on the first session even after navigating and remounting', async () => {
  localStorage.removeItem('115master_first_session')
  const sponsor = mountShell()
  await nextTick()
  expect(sponsor()).toBeUndefined()
  mocks.route.name = 'trash'
  const next = mountShell()
  await nextTick()
  expect(next()).toBeUndefined()
})

it.each(['library', 'library-film'])('skips sponsorship on return to %s', async (name) => {
  mocks.route.name = name
  const sponsor = mountShell()
  await nextTick()
  expect(sponsor()).toBeUndefined()
})

it.each(['drive', 'tags', 'trash'])('prompts on direct entry to %s', async (name) => {
  mocks.route.name = name
  const sponsor = mountShell()
  await nextTick()
  expect(sponsor()).toBe('赞助 115Master')
})

it('only prompts on the first Space visit and closes on redirect to login', async () => {
  mocks.route.name = ''
  const sponsor = mountShell()
  for (const name of ['login', 'mcp', 'video']) {
    mocks.route.name = name
    await nextTick()
    expect(sponsor()).toBeUndefined()
  }

  mocks.route.name = 'drive'
  await nextTick()
  expect(sponsor()).toBe('赞助 115Master')

  mocks.route.name = 'login'
  await nextTick()
  expect(sponsor()).toBeUndefined()

  mocks.route.name = 'drive'
  await nextTick()
  expect(sponsor()).toBeUndefined()
})

it('only shows the pending update after Space is ready and skips automatic sponsorship', async () => {
  mocks.screen.ready = false
  mocks.pending.mockReturnValue(true)
  mocks.load.mockResolvedValue({ body: '说明' })
  const prompt = mountShell()
  await nextTick()
  expect(prompt()).toBeUndefined()
  expect(mocks.load).not.toHaveBeenCalled()
  mocks.screen.ready = true
  await vi.waitFor(() => expect(prompt()).toBe('本次更新'))
  mocks.route.fullPath = '/drive/1'
  await nextTick()
  expect(prompt()).toBeUndefined()
  expect(mocks.load).toHaveBeenCalledOnce()
})

it('does not show an upgrade on return from a direct video visit', async () => {
  mocks.pending.mockReturnValue(true)
  mocks.route.name = 'video'
  const prompt = mountShell()
  await nextTick()
  mocks.route.name = 'drive'
  await nextTick()
  expect(mocks.load).not.toHaveBeenCalled()
  expect(prompt()).toBeUndefined()
})

it.each(['pointerdown', 'click', 'wheel', 'keydown', 'visibilitychange', 'pagehide'])('does not interrupt %s with a late release or sponsor', async (type) => {
  mocks.pending.mockReturnValue(true)
  let finish!: (value: unknown) => void
  mocks.load.mockReturnValue(new Promise(resolve => finish = resolve))
  const prompt = mountShell()
  await nextTick()
  expect(mocks.load).toHaveBeenCalledOnce()
  window.dispatchEvent(new Event(type))
  finish({ body: '说明' })
  await nextTick()
  await nextTick()
  expect(prompt()).toBeUndefined()
})

it('does not prompt after a verification dialog or a background startup', async () => {
  mocks.screen.busy = true
  const first = mountShell()
  await nextTick()
  mocks.screen.busy = false
  vi.mocked(document.hasFocus).mockReturnValue(false)
  const second = mountShell()
  await nextTick()
  vi.mocked(document.hasFocus).mockReturnValue(true)
  window.dispatchEvent(new Event('focus'))
  await nextTick()
  expect([first(), second()]).toEqual([undefined, undefined])
})

it('shows the userscript name as the MASTER development watermark', () => {
  const host = document.createElement('div')
  const app = createApp(App)
  app.mount(host)
  apps.push(app)

  const watermark = host.querySelector<HTMLElement>('[data-watermark-content]')

  expect(watermark?.dataset.watermarkContent).toBe('115Master-dev-test')
})

it('does not show the development watermark on the video page', () => {
  mocks.route.name = 'video'
  const host = document.createElement('div')
  const app = createApp(App)
  app.mount(host)
  apps.push(app)

  expect(host.querySelector('[data-watermark-content]')).toBeNull()
})

it.each(['drive', 'video'])('mounts the offline task center on the %s page', (name) => {
  mocks.route.name = name
  const host = document.createElement('div')
  const app = createApp(App)
  app.mount(host)
  apps.push(app)

  expect(host.querySelector('[data-offline-task-host]')).not.toBeNull()
  expect(host.querySelector('[data-upload-host]')).not.toBeNull()
  expect(host.querySelector('[data-background-task-tray]')).not.toBeNull()
  expect(!!host.querySelector('[data-task-entry-dock]')).toBe(name !== 'video')
})

it.each(['mcp', 'login', 'not-found'])('does not show task entries or task windows on the %s page', (name) => {
  mocks.route.name = name
  const host = document.createElement('div')
  const app = createApp(App)
  app.mount(host)
  apps.push(app)

  expect(host.querySelector('[data-offline-task-host]')).toBeNull()
  expect(host.querySelector('[data-upload-host]')).toBeNull()
  expect(host.querySelector('[data-background-task-tray]')).toBeNull()
  expect(host.querySelector('[data-task-entry-dock]')).toBeNull()
})

it('hides task entries and windows when returning to login and restores them after login', async () => {
  const host = document.createElement('div')
  const app = createApp(App)
  app.mount(host)
  apps.push(app)

  const tasks = () => host.querySelectorAll('[data-task-entry-dock], [data-background-task-tray], [data-upload-host], [data-offline-task-host]')
  expect(tasks()).toHaveLength(4)

  mocks.route.name = 'login'
  await nextTick()
  expect(tasks()).toHaveLength(0)

  mocks.route.name = 'drive'
  await nextTick()
  expect(tasks()).toHaveLength(4)
})

it('skips pending history boot sync on login and toggles it across route transitions', async () => {
  mocks.route.name = 'login'
  const host = document.createElement('div')
  const app = createApp(App)
  app.mount(host)
  apps.push(app)

  expect(mocks.historySync.start).not.toHaveBeenCalled()
  expect(mocks.historySync.stop).not.toHaveBeenCalled()

  mocks.route.name = 'drive'
  expect(mocks.historySync.start).toHaveBeenCalledTimes(1)
  expect(mocks.historySync.stop).not.toHaveBeenCalled()

  mocks.route.name = 'video'
  expect(mocks.historySync.start).toHaveBeenCalledTimes(1)
  expect(mocks.historySync.stop).not.toHaveBeenCalled()

  mocks.route.name = 'login'
  expect(mocks.historySync.stop).toHaveBeenCalledTimes(1)

  mocks.route.name = 'drive'
  expect(mocks.historySync.start).toHaveBeenCalledTimes(2)

  apps.pop()?.unmount()
  expect(mocks.historySync.stop).toHaveBeenCalledTimes(2)
})
