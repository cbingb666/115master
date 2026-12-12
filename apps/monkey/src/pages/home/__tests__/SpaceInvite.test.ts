// @vitest-environment jsdom
// @vitest-environment-options {"url":"https://115.com/?cid=0&offset=0&mode=wangpan"}

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { MASTER_BASE_URL } from '@/constants'
import {
  getLastOfficialEntry,
  isStayingOfficial,
  markStayOfficial,
  setLastOfficialEntry,
} from '@/utils/defaultEntry'

vi.mock('@/styles/main.css?inline', () => ({ default: '' }))
vi.mock('@/assets/logo.svg?url', () => ({ default: 'data:image/svg+xml,' }))

const { mountSpaceInvite } = await import('../SpaceInvite')

const popoverMethods = (['showPopover', 'hidePopover'] as const).map(name => ({
  name,
  descriptor: Object.getOwnPropertyDescriptor(HTMLElement.prototype, name),
}))

function getShadowRoot(): ShadowRoot {
  const host = document.getElementById('115master-space-invite')
  expect(host).not.toBeNull()
  expect(host?.shadowRoot).not.toBeNull()
  return host!.shadowRoot!
}

beforeEach(() => {
  document.body.replaceChildren()
  localStorage.clear()
  sessionStorage.clear()
  window.history.replaceState(null, '', 'https://115.com/?cid=0&offset=0&mode=wangpan')
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: false,
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }))
  HTMLElement.prototype.showPopover = vi.fn()
  HTMLElement.prototype.hidePopover = vi.fn()
})

afterEach(() => {
  document.body.replaceChildren()
  for (const { name, descriptor } of popoverMethods) {
    if (descriptor)
      Object.defineProperty(HTMLElement.prototype, name, descriptor)
    else
      Reflect.deleteProperty(HTMLElement.prototype, name)
  }
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  localStorage.clear()
  sessionStorage.clear()
})

describe('spaceInvite default entry integration', () => {
  it('starts expanded when not staying official and passes through valid cid', () => {
    window.history.replaceState(null, '', 'https://115.com/?cid=123456&offset=0&mode=wangpan')
    mountSpaceInvite(false)

    const shadow = getShadowRoot()
    const enterLink = shadow.querySelector<HTMLAnchorElement>('a')
    expect(enterLink).not.toBeNull()
    expect(enterLink?.textContent).toContain('进入 Space')
    expect(enterLink?.getAttribute('href')).toBe(`${MASTER_BASE_URL}/#/drive/all/123456`)
  })

  it('falls back to root Master drive URL when cid is 0', () => {
    window.history.replaceState(null, '', 'https://115.com/?cid=0&offset=0&mode=wangpan')
    mountSpaceInvite(false)

    const shadow = getShadowRoot()
    const enterLink = shadow.querySelector<HTMLAnchorElement>('a')
    expect(enterLink?.getAttribute('href')).toBe(`${MASTER_BASE_URL}/#/drive`)
  })

  it('starts collapsed when staying official, clears stay-official and records version on plain click', async () => {
    markStayOfficial()
    setLastOfficialEntry('classic')
    window.history.replaceState(null, '', 'https://115.com/storage/allfiles?cid=987654')
    mountSpaceInvite(false)

    const shadow = getShadowRoot()
    expect(shadow.querySelector('a')).toBeNull()
    const expandButton = shadow.querySelector<HTMLButtonElement>('button[aria-label="展开 115Master"]')
    expect(expandButton).not.toBeNull()

    expandButton!.click()
    await nextTick()

    const enterLink = shadow.querySelector<HTMLAnchorElement>('a')
    expect(enterLink?.getAttribute('href')).toBe(`${MASTER_BASE_URL}/#/drive/all/987654`)

    enterLink!.addEventListener('click', event => event.preventDefault())

    enterLink!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, ctrlKey: true }))
    expect(isStayingOfficial()).toBe(true)
    expect(getLastOfficialEntry()).toBe('classic')

    enterLink!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 1 }))
    expect(isStayingOfficial()).toBe(true)
    expect(getLastOfficialEntry()).toBe('classic')

    enterLink!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }))
    expect(isStayingOfficial()).toBe(false)
    expect(getLastOfficialEntry()).toBe('modern')
  })

  it('refreshes the Master destination when the official SPA navigates to another folder before clicking', () => {
    window.history.replaceState(null, '', 'https://115.com/storage/allfiles?cid=0&mode=wangpan')
    mountSpaceInvite(false)

    const shadow = getShadowRoot()
    const enterLink = shadow.querySelector<HTMLAnchorElement>('a')
    expect(enterLink?.getAttribute('href')).toBe(`${MASTER_BASE_URL}/#/drive`)

    window.history.replaceState(null, '', 'https://115.com/storage/allfiles?cid=777888&mode=wangpan')
    enterLink!.addEventListener('click', event => event.preventDefault())
    enterLink!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }))
    expect(enterLink?.getAttribute('href')).toBe(`${MASTER_BASE_URL}/#/drive/all/777888`)
  })
})
