// @vitest-environment jsdom

import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, h } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import Menu from '../Menu'

const state = vi.hoisted(() => ({
  snapshot: {
    enabled: false,
    syncing: false,
    indexPhase: 'idle',
    counts: { presentFiles: 0, processed: 0, unmatched: 0, failed: 0 },
  },
  percent: undefined as number | undefined,
}))

vi.mock('@/mediaLibrary', () => ({
  useMediaLibraryStore: () => state,
}))

async function mount(location = '/library') {
  const pinia = createPinia()
  setActivePinia(pinia)
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', redirect: '/drive' },
      { path: '/library', name: 'library', component: { render: () => null } },
      { path: '/drive', component: { render: () => null } },
      { path: '/drive/:area?/:cid?', name: 'drive', component: { render: () => null } },
      { path: '/drive/trash', name: 'trash', component: { render: () => null } },
    ],
  })
  const root = document.createElement('div')
  document.body.appendChild(root)
  const app = createApp({ render: () => h(Menu) })
  app.use(pinia)
  app.use(router)
  await router.push(location)
  await router.isReady()
  app.mount(root)
  return {
    root,
    dispose: () => {
      app.unmount()
      root.remove()
    },
  }
}

describe('library sidebar badge', () => {
  beforeEach(() => {
    state.snapshot = {
      enabled: false,
      syncing: false,
      indexPhase: 'idle',
      counts: { presentFiles: 0, processed: 0, unmatched: 0, failed: 0 },
    }
    state.percent = undefined
  })

  it('shows no badge while the library is disabled or fully processed', async () => {
    const menu = await mount()
    try {
      expect(menu.root.querySelector('[data-app-menu-library-badge]')).toBeNull()
      state.snapshot.enabled = true
      state.snapshot.counts = { presentFiles: 5, processed: 5, unmatched: 0, failed: 0 }
      await Promise.resolve()
      expect(menu.root.querySelector('[data-app-menu-library-badge]')).toBeNull()
    }
    finally {
      menu.dispose()
    }
  })

  it('keeps the library link separate from the pending badge link to audit results', async () => {
    state.snapshot = {
      enabled: true,
      syncing: false,
      indexPhase: 'idle',
      counts: { presentFiles: 5, processed: 5, unmatched: 1, failed: 2 },
    }
    const menu = await mount()
    try {
      const badge = menu.root.querySelector<HTMLElement>('[data-app-menu-library-badge]')!
      expect(badge.textContent).toBe('3 项待处理')
      expect(badge.dataset.badgeTone).toBe('pending')
      expect(badge.className).toContain('bg-warning/15')
      const navigation = menu.root.querySelector('nav[aria-label="影库"]')!
      const [link, auditLink] = navigation.querySelectorAll('a')
      expect(link.getAttribute('aria-current')).toBe('page')
      expect(link.textContent).toBe('影库')
      expect(link.getAttribute('href')).toBe('/library')
      expect(badge.closest('a')).toBe(auditLink)
      expect(auditLink.getAttribute('aria-label')).toBe('3 项待处理，查看匹配记录')
      expect(auditLink.getAttribute('title')).toContain('3 项待处理')
      expect(auditLink.getAttribute('href')).toBe('/library?panel=results&panelTab=issues')
    }
    finally {
      menu.dispose()
    }
  })

  it('shows scan progress with primary tone and accessible label while scanning', async () => {
    state.snapshot = {
      enabled: true,
      syncing: true,
      indexPhase: 'scanning_full',
      counts: { presentFiles: 10, processed: 4, unmatched: 2, failed: 1 },
    }
    state.percent = 40
    const menu = await mount()
    try {
      const badge = menu.root.querySelector<HTMLElement>('[data-app-menu-library-badge]')!
      expect(badge.textContent).toBe('40%')
      expect(badge.dataset.badgeTone).toBe('scanning')
      expect(badge.className).toContain('bg-primary/10')
      expect(badge.getAttribute('aria-label')).toBe('扫描中 40%')
      expect(badge.getAttribute('title')).toContain('扫描中 40%')
      const links = menu.root.querySelectorAll('nav[aria-label="影库"] a')
      expect(links).toHaveLength(1)
      expect(links[0].getAttribute('href')).toBe('/library')
    }
    finally {
      menu.dispose()
    }
  })

  it('falls back to scanning label before a percent is known', async () => {
    state.snapshot = {
      enabled: true,
      syncing: true,
      indexPhase: 'scanning_full',
      counts: { presentFiles: 0, processed: 0, unmatched: 0, failed: 0 },
    }
    const menu = await mount()
    try {
      const badge = menu.root.querySelector<HTMLElement>('[data-app-menu-library-badge]')!
      expect(badge.textContent).toBe('扫描中')
      expect(badge.dataset.badgeTone).toBe('scanning')
      expect(badge.getAttribute('aria-label')).toBe('扫描中')
      expect(badge.getAttribute('title')).toContain('扫描中')
    }
    finally {
      menu.dispose()
    }
  })
})
