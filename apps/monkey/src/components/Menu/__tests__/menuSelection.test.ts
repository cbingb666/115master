// @vitest-environment jsdom

import type { RouteLocationRaw } from 'vue-router'
import { expect, it, vi } from 'vitest'
import { createApp, h, nextTick, ref } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import Menu from '../Menu'

async function mountMenu(location: RouteLocationRaw, personalActive = false) {
  const personalLocationActive = ref(personalActive)
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', redirect: '/drive' },
      { name: 'trash', path: '/drive/trash', component: { render: () => null } },
      { name: 'drive', path: '/drive/:area?/:cid?', component: { render: () => null } },
    ],
  })
  const root = document.createElement('div')
  document.body.appendChild(root)
  const app = createApp({ render: () => h(Menu, { personalLocationActive: personalLocationActive.value }) })
  app.use(router)
  await router.push(location)
  await router.isReady()
  app.mount(root)

  return {
    root,
    router,
    personalLocationActive,
    current: () => [...root.querySelectorAll('a[aria-current="page"]')].map(link => link.textContent?.trim()),
    dispose() {
      app.unmount()
      root.remove()
    },
  }
}

it('keeps files and library in separate sidebar groups and opens recent playback between favorites and trash', async () => {
  const menu = await mountMenu('/drive')
  try {
    expect([...menu.root.querySelectorAll('nav[aria-label="文件与播放"] a')].map(link => link.textContent?.trim()))
      .toEqual(['全部文件', '收藏', '最近播放', '回收站'])
    expect([...menu.root.querySelectorAll('nav[aria-label="影库"] a')].map(link => link.textContent?.trim()))
      .toEqual(['影库'])
    expect(menu.root.querySelectorAll('nav + div[aria-hidden="true"]')).toHaveLength(1)
    expect(menu.root.querySelector('nav[aria-label="影库"] a')?.getAttribute('href')).toBe('/library')
    menu.root.querySelector<HTMLAnchorElement>('a[href="/drive/recent"]')!.click()
    await vi.waitFor(() => expect(menu.current()).toEqual(['最近播放']))
  }
  finally {
    menu.dispose()
  }
})

it('marks all files as the current location while browsing an ordinary folder', async () => {
  const menu = await mountMenu({ name: 'drive', params: { cid: 'archive' } })
  try {
    expect(menu.current()).toEqual(['全部文件'])
  }
  finally {
    menu.dispose()
  }
})

it('leaves the main navigation unselected when a personal location is current', async () => {
  const menu = await mountMenu('/drive?tags=7', true)
  try {
    expect(menu.current()).toEqual([])
    menu.personalLocationActive.value = false
    await nextTick()
    expect(menu.current()).toEqual(['全部文件'])
  }
  finally {
    menu.dispose()
  }
})

it('retains the favorites and trash location markers independently of personal locations', async () => {
  const menu = await mountMenu({ name: 'drive', params: { area: 'star', cid: '' } }, true)
  try {
    expect(menu.current()).toEqual(['收藏'])
    await menu.router.push({ name: 'trash' })
    await nextTick()
    expect(menu.current()).toEqual(['回收站'])
  }
  finally {
    menu.dispose()
  }
})

it('returns from favorites to all files without keeping the previous area', async () => {
  const menu = await mountMenu({ name: 'drive', params: { area: 'star', cid: '' } })
  try {
    const allFiles = [...menu.root.querySelectorAll('a')].find(link => link.textContent?.trim() === '全部文件')!
    allFiles.click()
    await vi.waitFor(() => {
      expect(menu.router.currentRoute.value.fullPath).toBe('/drive')
      expect(menu.current()).toEqual(['全部文件'])
    })
  }
  finally {
    menu.dispose()
  }
})
