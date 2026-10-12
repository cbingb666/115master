// @vitest-environment jsdom

import { afterEach, expect, it, vi } from 'vitest'
import { createApp } from 'vue'

const mocks = vi.hoisted(() => ({
  route: { name: 'drive' },
}))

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
    setup: (_, { slots }) => () => slots.default?.(),
  })

  return {
    DndRoot: Host,
    ModalHost: Host,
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

vi.mock('@/app/modal', () => ({ appModal: {} }))
vi.mock('@/components', async () => {
  const { defineComponent } = await import('vue')
  return {
    GlobalSearchDialog: defineComponent({ setup: () => () => null }),
    ToastContainer: defineComponent({
      setup: (_, { slots }) => () => slots.default?.(),
    }),
    useSponsorBoot: () => {},
  }
})
vi.mock('@/components/Preferences', async () => {
  const { defineComponent } = await import('vue')
  return {
    PreferencesDialog: defineComponent({ setup: () => () => null }),
  }
})
// This suite isolates the application shell's watermark from feature hosts.
vi.mock('@/components/Uploads/UploadHost.vue', async () => {
  const { defineComponent } = await import('vue')
  return { default: defineComponent({ setup: () => () => null }) }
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

it('shows the userscript name as the MASTER development watermark', () => {
  const host = document.createElement('div')
  const app = createApp(App)
  app.mount(host)
  apps.push(app)

  const watermark = host.querySelector<HTMLElement>('[data-watermark-content]')

  expect(import.meta.env.DEV).toBe(true)
  expect(watermark?.dataset.watermarkContent).toBe('115Master-dev-test')
  expect(watermark?.dataset.watermarkOpacity).toBe('0.09')
  expect(watermark?.classList).toContain('fixed')
  expect(watermark?.classList).toContain('inset-0')
  expect(watermark?.classList).toContain('pointer-events-none')
  expect(watermark?.classList).toContain('ui-z-watermark')
})

it('does not show the development watermark on the video page', () => {
  mocks.route.name = 'video'
  const host = document.createElement('div')
  const app = createApp(App)
  app.mount(host)
  apps.push(app)

  expect(host.querySelector('[data-watermark-content]')).toBeNull()
})
