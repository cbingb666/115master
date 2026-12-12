// @vitest-environment jsdom

import { afterEach, expect, it, vi } from 'vitest'
import { createApp, nextTick, reactive } from 'vue'

const mocks = vi.hoisted(() => ({
  route: { name: 'drive' },
}))
mocks.route = reactive(mocks.route)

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
    Modal: defineComponent({
      props: { open: Boolean, label: String },
      setup: props => () => props.open ? h('div', { role: 'dialog' }, props.label) : null,
    }),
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
  return { default: defineComponent({ setup: () => () => null }) }
})
vi.mock('@/pages/video/data/historySync', () => ({
  startPendingHistoryBootSync: () => () => {},
}))

vi.mock('@/app/modal', () => ({ appModal: {} }))
vi.mock('@/components', async () => {
  const { defineComponent } = await import('vue')
  const { SponsorDialog, useSponsorBoot } = await import('@/components/Sponsor')
  return {
    GlobalSearchDialog: defineComponent({ setup: () => () => null }),
    SponsorDialog,
    ToastContainer: defineComponent({
      setup: (_, { slots }) => () => slots.default?.(),
    }),
    useSponsorBoot,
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

afterEach(() => {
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

it.each(['mcp', 'login'])('does not show task entries or task windows on the %s page', (name) => {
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
