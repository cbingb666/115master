// @vitest-environment jsdom

import { PopupHost } from '@115master/ui'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, nextTick } from 'vue'
import { userSettings } from '@/utils/userSettings'
import PreferencesContent from '../PreferencesContent'

vi.mock('$', () => ({
  GM_info: { script: { name: '115Master' } },
}))

vi.mock('virtual:player-core-metadata', () => ({
  playerCoreMetadata: [],
}))

const apps: ReturnType<typeof createApp>[] = []

function mountDisplayPreferences() {
  const root = document.createElement('div')
  document.body.append(root)
  const app = createApp({
    render: () => h(PopupHost, null, {
      default: () => h(PreferencesContent, { section: ['display'] }),
    }),
  })
  app.mount(root)
  apps.push(app)
  return root
}

function getSection(root: ParentNode, name: string) {
  const section = root.querySelector<HTMLElement>(`section[aria-label="${name}"]`)
  expect(section, `section "${name}"`).not.toBeNull()
  return section!
}

function getCheckboxInSection(section: HTMLElement, labelText: string) {
  const label = [...section.querySelectorAll('label')].find(item => item.textContent?.trim() === labelText)
  expect(label, `label "${labelText}"`).toBeDefined()
  const id = label!.getAttribute('for')
  expect(id).toBeTruthy()
  const input = section.querySelector<HTMLInputElement>(`input[type="checkbox"][id="${id}"]`)
  expect(input, `checkbox for "${labelText}"`).not.toBeNull()
  return input!
}

beforeEach(() => {
  localStorage.clear()
  userSettings.value.showOfficialMoviePreview = false
  userSettings.value.showOfficialActressAvatar = false
  userSettings.value.showDriveActressAvatar = false
  userSettings.value.showPlayerMovieInfo = false
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query.includes('min-width'),
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }))
})

afterEach(() => {
  apps.splice(0).forEach(app => app.unmount())
  document.body.replaceChildren()
  vi.unstubAllGlobals()
  localStorage.clear()
})

describe('preferences display and browsing toggles', () => {
  it('renders all four scoped switches, preserves load mode, and displays exact help copy on click', async () => {
    const root = mountDisplayPreferences()
    const drive = getSection(root, '文件浏览')
    const official = getSection(root, '官方文件浏览')
    const player = getSection(root, '播放页')

    expect(drive.querySelector('select#drive-list-load-mode')).not.toBeNull()

    const driveAvatar = getCheckboxInSection(drive, '预览演员头像')
    const officialMovie = getCheckboxInSection(official, '预览影片资料')
    const officialAvatar = getCheckboxInSection(official, '预览演员头像')
    const playerMovie = getCheckboxInSection(player, '展示影片信息')

    expect(new Set([driveAvatar.id, officialMovie.id, officialAvatar.id, playerMovie.id]).size).toBe(4)
    expect(driveAvatar.checked).toBe(false)
    expect(officialMovie.checked).toBe(false)
    expect(officialAvatar.checked).toBe(false)
    expect(playerMovie.checked).toBe(false)

    const helpCases = [
      { section: drive, title: '文件浏览预览演员头像帮助', text: '根据文件夹名称预览演员头像' },
      { section: official, title: '官方文件浏览预览影片资料帮助', text: '根据文件命名匹配影片信息\n支持：JavDB、JavBus' },
      { section: official, title: '官方文件浏览预览演员头像帮助', text: '根据文件夹名称预览演员头像' },
      { section: player, title: '播放页展示影片信息帮助', text: '根据文件命名匹配影片信息\n支持：JavDB、JavBus' },
    ]

    for (const item of helpCases) {
      const trigger = item.section.querySelector<HTMLButtonElement>(`button[aria-label="${item.title}"]`)
      expect(trigger, `help button "${item.title}"`).not.toBeNull()
      trigger!.click()
      await nextTick()
      const dialog = document.querySelector<HTMLElement>(`[role="dialog"][aria-label="${item.title}"]`)
      expect(dialog).not.toBeNull()
      expect(dialog!.textContent?.trim()).toBe(item.text)
      trigger!.click()
      await nextTick()
    }
  })

  it('toggles each switch independently and persists across remounts', async () => {
    const root = mountDisplayPreferences()
    const drive = getSection(root, '文件浏览')
    const official = getSection(root, '官方文件浏览')
    const player = getSection(root, '播放页')

    const driveAvatar = getCheckboxInSection(drive, '预览演员头像')
    const officialMovie = getCheckboxInSection(official, '预览影片资料')
    const officialAvatar = getCheckboxInSection(official, '预览演员头像')
    const playerMovie = getCheckboxInSection(player, '展示影片信息')

    function setChecked(input: HTMLInputElement, checked: boolean) {
      input.checked = checked
      input.dispatchEvent(new Event('change', { bubbles: true }))
    }

    setChecked(officialMovie, true)
    await nextTick()
    expect({
      officialMovie: userSettings.value.showOfficialMoviePreview,
      officialAvatar: userSettings.value.showOfficialActressAvatar,
      driveAvatar: userSettings.value.showDriveActressAvatar,
      playerMovie: userSettings.value.showPlayerMovieInfo,
    }).toEqual({
      officialMovie: true,
      officialAvatar: false,
      driveAvatar: false,
      playerMovie: false,
    })

    setChecked(driveAvatar, true)
    setChecked(officialAvatar, true)
    setChecked(playerMovie, true)
    await nextTick()

    expect(JSON.parse(localStorage.getItem('115Master_user_settings')!)).toMatchObject({
      showOfficialMoviePreview: true,
      showOfficialActressAvatar: true,
      showDriveActressAvatar: true,
      showPlayerMovieInfo: true,
    })

    apps.splice(0).forEach(app => app.unmount())
    document.body.replaceChildren()

    const remounted = mountDisplayPreferences()
    expect(getCheckboxInSection(getSection(remounted, '文件浏览'), '预览演员头像').checked).toBe(true)
    expect(getCheckboxInSection(getSection(remounted, '官方文件浏览'), '预览影片资料').checked).toBe(true)
    expect(getCheckboxInSection(getSection(remounted, '官方文件浏览'), '预览演员头像').checked).toBe(true)
    expect(getCheckboxInSection(getSection(remounted, '播放页'), '展示影片信息').checked).toBe(true)
  })
})
