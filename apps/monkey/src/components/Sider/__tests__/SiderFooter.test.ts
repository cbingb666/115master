// @vitest-environment jsdom

import { PopupHost } from '@115master/ui'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, h } from 'vue'
import {
  OFFICIAL_INTENT_PARAM,
  runDefaultEntryRedirect,
  setLastOfficialEntry,
  STAY_OFFICIAL_SESSION_KEY,
  USER_SETTINGS_STORAGE_KEY,
} from '@/utils/defaultEntry'
import SiderFooter from '../SiderFooter'

vi.mock('@/components/Sponsor', () => ({
  useSponsorDialog: () => vi.fn(),
}))

vi.mock('../SiderMenuButton', () => ({
  default: () => h('button', { 'type': 'button', 'aria-label': '更多' }),
}))

const apps: ReturnType<typeof createApp>[] = []

function mountFooter() {
  const root = document.createElement('div')
  document.body.append(root)
  const app = createApp({
    render: () => h(PopupHost, null, {
      default: () => h(SiderFooter),
    }),
  })
  app.mount(root)
  apps.push(app)
  return root
}

beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
})

afterEach(() => {
  apps.splice(0).forEach(app => app.unmount())
  document.body.replaceChildren()
  localStorage.clear()
  sessionStorage.clear()
  vi.restoreAllMocks()
})

describe('siderFooter return to official link', () => {
  it('stays on the official drive even if the site strips the return parameter', () => {
    localStorage.setItem(USER_SETTINGS_STORAGE_KEY, JSON.stringify({ defaultOpenMaster: true }))
    const root = mountFooter()
    const link = root.querySelector<HTMLAnchorElement>('a[aria-label="返回 115 官方页面"]')!
    root.addEventListener('click', event => event.preventDefault())

    link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: true }))
    expect(sessionStorage.getItem(STAY_OFFICIAL_SESSION_KEY)).toBeNull()

    link.click()
    const replaceLocation = vi.fn()
    expect(runDefaultEntryRedirect({
      href: 'https://115.com/storage/allfiles?cid=0&mode=wangpan',
      isTopWindow: true,
      stop: vi.fn(),
      replaceLocation,
    })).toBe(false)
    expect(replaceLocation).not.toHaveBeenCalled()
  })

  it('defaults to classic official drive URL with one-time official intent', () => {
    const root = mountFooter()
    const link = root.querySelector<HTMLAnchorElement>('a[aria-label="返回 115 官方页面"]')

    expect(link).not.toBeNull()
    expect(link?.getAttribute('href')).toBe(
      `https://115.com/?cid=0&offset=0&mode=wangpan&${OFFICIAL_INTENT_PARAM}=1`,
    )
    expect(sessionStorage.getItem(STAY_OFFICIAL_SESSION_KEY)).toBeNull()
  })

  it('uses remembered modern official drive URL when last official entry is modern', () => {
    setLastOfficialEntry('modern')
    const root = mountFooter()
    const link = root.querySelector<HTMLAnchorElement>('a[aria-label="返回 115 官方页面"]')

    expect(link?.getAttribute('href')).toBe(
      `https://115.com/storage/allfiles?cid=0&mode=wangpan&${OFFICIAL_INTENT_PARAM}=1`,
    )
    expect(sessionStorage.getItem(STAY_OFFICIAL_SESSION_KEY)).toBeNull()
  })
})
