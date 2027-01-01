// @vitest-environment jsdom

import type { VNode } from 'vue'
import { ModalHost, PopupHost } from '@115master/ui'
import { findByRole, findByText, getByLabelText, getByRole, queryByRole } from '@testing-library/dom'
import dayjs from 'dayjs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, Fragment, h, nextTick } from 'vue'
import PKG from '@/../package.json'
import { createLocalizedModalService } from '@/app/modal'
import * as releases from '@/components/Releases/releases'
import { SponsorDialog } from '@/components/Sponsor'
import { dataCache } from '@/utils/cache'
import { GMRequest } from '@/utils/request/gmRequest'
import { userSettings } from '@/utils/userSettings'
import { closePreferencesDialog, openPreviousRelease, resetPreferencesDialog, usePreferencesDialog } from '../dialog'
import PreferencesContent from '../PreferencesContent'
import { PreferencesDialog } from '../PreferencesDialog'

const userscript = vi.hoisted(() => ({
  openInTab: vi.fn(),
  supportsOpenInTab: true,
  version: undefined as string | undefined,
}))

vi.mock('$', () => ({
  GM_getValue: vi.fn(),
  GM_info: {
    script: {
      name: '115Master',
      get version() {
        return userscript.version
      },
    },
  },
  get GM_openInTab() {
    return userscript.supportsOpenInTab ? userscript.openInTab : undefined
  },
}))

vi.mock('virtual:player-core-metadata', () => ({
  playerCoreMetadata: [],
}))

const apps: ReturnType<typeof createApp>[] = []
const dialogMethods = (['showModal', 'close'] as const).map(name => ({
  name,
  descriptor: Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, name),
}))

function stubViewport(desktop: boolean) {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: desktop && query.includes('min-width'),
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }))
}

function stubDialogMethods() {
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true
  }
  HTMLDialogElement.prototype.close = function () {
    this.open = false
    this.dispatchEvent(new Event('close'))
  }
}

function mountContent(renderContent: () => VNode) {
  const root = document.createElement('div')
  document.body.append(root)
  const service = createLocalizedModalService()
  const app = createApp({
    render: () => h(PopupHost, null, {
      default: () => h(ModalHost, { service }, { default: renderContent }),
    }),
  })
  app.mount(root)
  apps.push(app)
  return root
}

function mountPreferences(props: Record<string, unknown>) {
  return mountContent(() => h(PreferencesContent, props))
}

function mountDisplayPreferences() {
  return mountPreferences({ section: ['display'] })
}

function getNav(root: ParentNode, name: string) {
  const navs = root.querySelectorAll<HTMLElement>(`nav[aria-label="${name}"]`)
  expect(navs, `nav "${name}"`).toHaveLength(1)
  return navs[0]!
}

function rowLabels(container: ParentNode) {
  return [...container.querySelectorAll('.ui-action-row__label')].map(item => item.textContent)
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
  userscript.openInTab.mockClear()
  userscript.supportsOpenInTab = true
  userscript.version = undefined
  localStorage.clear()
  userSettings.value.defaultOpenMaster = false
  userSettings.value.showOfficialMoviePreview = false
  userSettings.value.showOfficialActressAvatar = false
  userSettings.value.showDriveActressAvatar = false
  userSettings.value.showPlayerMovieInfo = false
  userSettings.value.imageClickZoom = 3
  stubViewport(true)
})

afterEach(() => {
  apps.splice(0).forEach(app => app.unmount())
  document.body.replaceChildren()
  closePreferencesDialog()
  resetPreferencesDialog()
  for (const { name, descriptor } of dialogMethods) {
    if (descriptor)
      Object.defineProperty(HTMLDialogElement.prototype, name, descriptor)
    else
      Reflect.deleteProperty(HTMLDialogElement.prototype, name)
  }
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  localStorage.clear()
  window.dispatchEvent(new StorageEvent('storage', { storageArea: localStorage }))
})

describe('preferences display and browsing toggles', () => {
  it('renders the default entry toggle before display, shows help on click, and persists across remounts', async () => {
    const root = mountDisplayPreferences()
    const sections = [...root.querySelectorAll<HTMLElement>('section[aria-label]')]
    const sectionLabels = sections.map(section => section.getAttribute('aria-label'))
    expect(sectionLabels.indexOf('启动')).toBe(0)
    expect(sectionLabels.indexOf('浏览')).toBe(1)

    const entrySection = getSection(root, '启动')
    const toggle = getCheckboxInSection(entrySection, '打开即进 115Master Space')
    expect(toggle.id).toBe('pref-default-open-master')
    expect(toggle.checked).toBe(false)

    const help = { name: '打开即进 115Master Space 帮助' }
    const helpText = '只在 115 网盘主页生效。侧栏左下角可随时返回官方页面。'
    expect(entrySection.textContent).not.toContain(helpText)
    expect(queryByRole(document.body, 'dialog', help)).toBeNull()

    getByRole(entrySection, 'button', help).click()
    expect((await findByRole(document.body, 'dialog', help)).textContent?.trim()).toBe(helpText)
    expect(toggle.checked).toBe(false)
    expect(userSettings.value.defaultOpenMaster).toBe(false)

    toggle.checked = true
    toggle.dispatchEvent(new Event('change', { bubbles: true }))
    await nextTick()

    expect(userSettings.value.defaultOpenMaster).toBe(true)
    expect(JSON.parse(localStorage.getItem('115Master_user_settings')!)).toMatchObject({
      defaultOpenMaster: true,
    })

    apps.splice(0).forEach(app => app.unmount())
    document.body.replaceChildren()

    const remounted = mountDisplayPreferences()
    expect(
      getCheckboxInSection(getSection(remounted, '启动'), '打开即进 115Master Space').checked,
    ).toBe(true)
  })

  it('keeps the entry help visible inside mobile preferences', async () => {
    stubViewport(false)
    stubDialogMethods()
    usePreferencesDialog()(['display'])
    const root = mountContent(() => h(PreferencesDialog))
    const preferences = await findByRole(root, 'dialog', { name: '浏览' })
    const help = { name: '打开即进 115Master Space 帮助' }

    getByRole(preferences, 'button', help).click()
    const panel = await findByRole(root, 'dialog', help)
    expect(panel.textContent).toContain('只在 115 网盘主页生效')
  })

  it('renders the scoped switches and help, and no longer keeps player info in display preferences', async () => {
    const root = mountDisplayPreferences()
    const drive = getSection(root, 'Space 列表')
    const official = getSection(root, '115 原生列表')
    expect(root.querySelector('section[aria-label="播放页"]')).toBeNull()

    expect(drive.querySelector('select#drive-list-load-mode')).not.toBeNull()

    const driveAvatar = getCheckboxInSection(drive, '显示演员头像')
    const officialMovie = getCheckboxInSection(official, '显示影片资料')
    const officialAvatar = getCheckboxInSection(official, '显示演员头像')

    expect(new Set([driveAvatar.id, officialMovie.id, officialAvatar.id]).size).toBe(3)
    expect(driveAvatar.checked).toBe(false)
    expect(officialMovie.checked).toBe(false)
    expect(officialAvatar.checked).toBe(false)

    const helpCases = [
      { section: drive, title: 'Space 列表显示演员头像帮助', text: '按文件夹名显示演员头像' },
      { section: official, title: '115 原生列表显示影片资料帮助', text: '按文件名匹配影片信息（JavDB、JavBus）' },
      { section: official, title: '115 原生列表显示演员头像帮助', text: '按文件夹名显示演员头像' },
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
    const drive = getSection(root, 'Space 列表')
    const official = getSection(root, '115 原生列表')

    const driveAvatar = getCheckboxInSection(drive, '显示演员头像')
    const officialMovie = getCheckboxInSection(official, '显示影片资料')
    const officialAvatar = getCheckboxInSection(official, '显示演员头像')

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
    }).toEqual({
      officialMovie: true,
      officialAvatar: false,
      driveAvatar: false,
    })

    setChecked(driveAvatar, true)
    setChecked(officialAvatar, true)
    await nextTick()

    expect(JSON.parse(localStorage.getItem('115Master_user_settings')!)).toMatchObject({
      showOfficialMoviePreview: true,
      showOfficialActressAvatar: true,
      showDriveActressAvatar: true,
    })

    apps.splice(0).forEach(app => app.unmount())
    document.body.replaceChildren()

    const remounted = mountDisplayPreferences()
    expect(getCheckboxInSection(getSection(remounted, 'Space 列表'), '显示演员头像').checked).toBe(true)
    expect(getCheckboxInSection(getSection(remounted, '115 原生列表'), '显示影片资料').checked).toBe(true)
    expect(getCheckboxInSection(getSection(remounted, '115 原生列表'), '显示演员头像').checked).toBe(true)
  })

  it('在图片浏览分组设置单击放大倍率', async () => {
    const root = mountDisplayPreferences()
    const images = getSection(root, '图片浏览')
    const select = images.querySelector('select')!

    expect([...select.options].map(option => option.textContent)).toEqual(['2×', '3×', '5×', '7×', '10×'])
    expect(select.value).toBe('3')
    select.value = '10'
    select.dispatchEvent(new Event('change', { bubbles: true }))
    await nextTick()

    expect(userSettings.value.imageClickZoom).toBe(10)
    expect(JSON.parse(localStorage.getItem('115Master_user_settings')!)).toMatchObject({ imageClickZoom: 10 })
  })
})

describe('preferences navigation rows', () => {
  it('renders the mobile root menu as ActionRow buttons inside a FieldGroup', () => {
    stubViewport(false)
    const onUpdate = vi.fn()
    const root = mountPreferences({ 'section': null, 'onUpdate:section': onUpdate })
    const nav = getNav(root, '偏好设置分类')

    expect(nav.querySelector('.ui-field-group')).not.toBeNull()
    const rows = [...nav.querySelectorAll<HTMLButtonElement>('button.ui-action-row')]
    expect(rowLabels(nav)).toEqual(['账号', '浏览', '搜索', '快捷键', '缓存', '磁力下载', '播放器', '影库', '发布日志', '关于'])
    expect(rows.every(row => row.closest('.ui-field-group__body'))).toBe(true)

    rows.forEach(row => row.click())
    expect(onUpdate.mock.calls.map(([section]) => section)).toEqual([
      ['account'],
      ['display'],
      ['search'],
      ['shortcuts'],
      ['cache'],
      ['magnet'],
      ['player'],
      ['library'],
      ['releases'],
      ['about'],
    ])
  })

  it('renders the mobile player submenu as ActionRow buttons inside a FieldGroup', () => {
    stubViewport(false)
    const onUpdate = vi.fn()
    const root = mountPreferences({ 'section': ['player'], 'onUpdate:section': onUpdate })

    expect(root.querySelector('nav[aria-label="偏好设置分类"]')).toBeNull()
    const nav = getNav(root, '播放器偏好分类')
    expect(nav.querySelector('.ui-field-group')).not.toBeNull()
    expect(rowLabels(nav)).toEqual(['播放', '控制栏', '快捷键'])

    nav.querySelectorAll<HTMLButtonElement>('button.ui-action-row').forEach(row => row.click())
    expect(onUpdate.mock.calls.map(([section]) => section)).toEqual([
      ['player', 'play'],
      ['player', 'controls'],
      ['shortcuts', 'player'],
    ])
  })

  it('点击应用版本行在新标签页查看所有发布版本', () => {
    const root = mountPreferences({ section: ['about'] })
    const link = getByRole(getSection(root, '应用'), 'link', { name: /查看所有版本/ })
    const href = `${PKG.homepage}/releases`

    expect(link.textContent).toContain(`v${PKG.version}`)
    expect(link.getAttribute('title')).toBe('查看所有版本')
    expect(link.getAttribute('href')).toBe(href)
    expect(link.getAttribute('target')).toBe('_blank')
    expect(link.getAttribute('rel')).toBe('noopener noreferrer')
    link.click()
    expect(userscript.openInTab).toHaveBeenCalledWith(href, { active: true })
  })

  it('关于页优先展示运行时的 GM_info 脚本版本号', () => {
    userscript.version = '2.2.2-pr.481.522'
    const root = mountPreferences({ section: ['about'] })
    const section = getSection(root, '应用')
    const link = getByRole(section, 'link', {
      name: '115Master v2.2.2-pr.481.522，查看所有版本',
    })

    expect(link.textContent).toContain('v2.2.2-pr.481.522')
    expect(queryByRole(section, 'link', { name: /切回正式版/ })).toBeNull()
    expect(section.textContent).not.toContain('当前处于预览版通道')
  })

  it('正式版关于页不展示预览版通道提示和切回正式版入口', () => {
    userscript.version = '2.3.1'
    const root = mountPreferences({ section: ['about'] })
    const section = getSection(root, '应用')

    expect(queryByRole(section, 'link', { name: /切回正式版/ })).toBeNull()
    expect(section.textContent).not.toContain('当前处于预览版通道')
  })

  it('预览版关于页展示通道状态并提供切回正式版直链', () => {
    userscript.version = '2.3.2-canary.42'
    const root = mountPreferences({ section: ['about'] })
    const section = getSection(root, '应用')
    const stableHref = `${PKG.homepage}/releases/latest/download/115master.user.js`

    expect(section.textContent).toContain('v2.3.2-canary.42')
    expect(section.textContent).toContain('更新通道')
    expect(section.textContent).toContain('预览版')
    expect(section.textContent).toContain('当前处于预览版通道')

    const rollbackLink = getByRole(section, 'link', { name: /切回正式版/ })
    expect(rollbackLink.getAttribute('href')).toBe(stableHref)
    expect(rollbackLink.getAttribute('target')).toBe('_blank')
    expect(rollbackLink.getAttribute('rel')).toBe('noopener noreferrer')
    rollbackLink.click()
    expect(userscript.openInTab).toHaveBeenCalledWith(stableHref, { active: true })
  })

  it('renders about links as ActionRow anchors', () => {
    const root = mountPreferences({ section: ['about'] })
    const links = [...getSection(root, '相关链接').querySelectorAll<HTMLAnchorElement>('a.ui-action-row')]

    expect(links.map(link => ({
      label: link.querySelector('.ui-action-row__label')?.textContent,
      href: link.getAttribute('href'),
      target: link.getAttribute('target'),
      title: link.getAttribute('title'),
    }))).toEqual([
      { label: 'GitHub 主页', href: PKG.homepage, target: '_blank', title: 'GitHub 主页' },
      { label: '提交反馈', href: `${PKG.bugs.url}/new/choose`, target: '_blank', title: '提交反馈' },
    ])
    expect(links[1]!.getAttribute('rel')).toBe('noopener noreferrer')
  })

  it('opens each about link in a new tab through the userscript manager', () => {
    const root = mountPreferences({ section: ['about'] })
    const links = getSection(root, '相关链接').querySelectorAll<HTMLAnchorElement>('a[href]')

    for (const link of links) {
      const click = new MouseEvent('click', { bubbles: true, cancelable: true })
      expect(link.dispatchEvent(click)).toBe(false)
    }

    expect(userscript.openInTab.mock.calls).toEqual([
      [PKG.homepage, { active: true }],
      [`${PKG.bugs.url}/new/choose`, { active: true }],
    ])
  })

  it('opens the sponsor dialog from about and returns to preferences after either action', async () => {
    stubDialogMethods()
    usePreferencesDialog()(['about'])
    const root = mountContent(() => h(Fragment, [h(PreferencesDialog), h(SponsorDialog)]))
    const preferencesDialog = { name: '偏好设置' }
    const sponsorDialog = { name: '赞助 115Master' }

    async function showSponsor() {
      const preferences = await findByRole(root, 'dialog', preferencesDialog)
      getByRole(preferences, 'button', { name: '赞助' }).click()
      return findByRole(root, 'dialog', sponsorDialog)
    }

    const dialog = await showSponsor()
    const close = getByRole(dialog, 'button', { name: '关闭' })
    expect(queryByRole(root, 'dialog', preferencesDialog)).toBeNull()
    await vi.waitFor(() => expect(document.activeElement).toBe(close))
    close.click()
    await vi.waitFor(() => expect(queryByRole(root, 'dialog', sponsorDialog)).toBeNull())
    expect(localStorage.getItem('115master_sponsor_clicked_version')).toBeNull()

    const link = getByRole(await showSponsor(), 'link', { name: '前往赞助' })
    expect(link.getAttribute('href')).toBe(PKG.funding)
    expect(link.getAttribute('target')).toBe('_blank')
    expect(link.getAttribute('rel')).toBe('noopener noreferrer')
    link.click()

    expect(localStorage.getItem('115master_sponsor_clicked_version')).toBe(PKG.version)
    await vi.waitFor(() => expect(queryByRole(root, 'dialog', sponsorDialog)).toBeNull())
    await findByRole(root, 'dialog', preferencesDialog)
  })

  it('lets the browser open about links when the userscript API is unavailable', () => {
    userscript.supportsOpenInTab = false
    const root = mountPreferences({ section: ['about'] })
    const links = getSection(root, '相关链接').querySelectorAll<HTMLAnchorElement>('a[href]')

    for (const link of links) {
      const click = new MouseEvent('click', { bubbles: true, cancelable: true })
      expect(link.dispatchEvent(click)).toBe(true)
    }
  })

  it('keeps the desktop sidebar with expanded player child items', () => {
    const onUpdate = vi.fn()
    const root = mountPreferences({ 'section': ['player', 'controls'], 'onUpdate:section': onUpdate })
    const nav = getNav(root, '偏好设置分类')

    expect(nav.querySelector('.ui-action-row')).toBeNull()
    expect(root.querySelector('nav[aria-label="播放器偏好分类"]')).toBeNull()
    const buttons = [...nav.querySelectorAll<HTMLButtonElement>('button')]
    expect(buttons.map(button => button.textContent?.trim())).toEqual([
      '账号',
      '浏览',
      '搜索',
      '快捷键',
      '缓存',
      '磁力下载',
      '播放器',
      '播放',
      '控制栏',
      '快捷键',
      '影库',
      '发布日志',
      '关于',
    ])
    const player = buttons[6]!
    expect(player.getAttribute('aria-expanded')).toBe('true')
    expect(buttons[8]!.getAttribute('aria-current')).toBe('page')

    buttons[1]!.click()
    player.click()
    buttons[9]!.click()
    buttons[11]!.click()
    expect(onUpdate.mock.calls.map(([section]) => section)).toEqual([
      ['display'],
      ['player', 'play'],
      ['shortcuts', 'player'],
      ['releases'],
    ])
  })

  it('filters sections by magnet download keywords', async () => {
    const root = mountPreferences({ section: ['display'] })
    const search = getByLabelText(root, '搜索偏好设置') as HTMLInputElement
    for (const keyword of ['ed2k', '电驴', '电驴磁力', '一键打开', '离线任务', '一键离线']) {
      search.value = keyword
      search.dispatchEvent(new Event('input', { bubbles: true }))
      await nextTick()
      const nav = getNav(root, '偏好设置分类')
      const buttons = [...nav.querySelectorAll<HTMLButtonElement>('button')]
      expect(buttons.map(b => b.textContent?.trim())).toEqual(['磁力下载'])
    }
  })

  it('filters sections by concrete sub-setting keywords for library and sources', async () => {
    const pick = vi.fn()
    const root = mountPreferences({ 'section': ['display'], 'onUpdate:section': pick })
    const search = getByLabelText(root, '搜索偏好设置') as HTMLInputElement
    const cases = [
      ['扫描范围', '扫描范围', ['library', 'scope']],
      ['自动匹配', '自动匹配新视频', ['library']],
      ['开启引导', '影库', ['library']],
      ['关闭影库', '影库', ['library']],
      ['清空', '影库', ['library']],
      ['匹配记录', '影库', ['library']],
      ['NFO', '影片来源', ['library', 'sources']],
      ['来源', '影片来源', ['library', 'sources']],
      ['来源密钥', '来源密钥', ['library', 'sources', 'keys']],
      ['StashDB', 'StashDB', ['library', 'sources', 'keys', 'StashDB']],
      ['ThePornDB', 'ThePornDB', ['library', 'sources', 'keys', 'ThePornDB']],
      ['TMDB', 'TMDB', ['library', 'sources', 'keys', 'TMDB']],
      ['来源顺序', '影片来源', ['library', 'sources']],
      ['电影来源', '电影来源', ['library', 'sources', 'movie']],
      ['剧集', '剧集来源', ['library', 'sources', 'tv_episode']],
      ['R18.dev', '离线资料库', ['library', 'sources', 'offline']],
      ['快捷键', '快捷键', ['shortcuts']],
    ] as const
    for (const [keyword, label, target] of cases) {
      search.value = keyword
      search.dispatchEvent(new Event('input', { bubbles: true }))
      await nextTick()
      const nav = getNav(root, '偏好设置分类')
      const buttons = [...nav.querySelectorAll<HTMLButtonElement>('button')]
      expect(buttons.map(b => b.textContent?.trim()), keyword).toEqual([label])
      buttons[0]!.click()
      expect(pick).toHaveBeenLastCalledWith(target)
    }
  })
})

describe('release history', () => {
  const tag = `v${PKG.version}`
  const current = {
    id: 2,
    tag_name: tag,
    draft: false as const,
    body: '## 改动\n- `文件`\n## 安装与升级\n- [查看详情](https://github.com/example/project)\n<script>bad()</script>\n![外部图片](https://example.invalid/image.png)\n[隐藏](javascript:bad)',
    published_at: '2026-01-02T01:02:03Z',
    html_url: `${PKG.homepage}/releases/tag/${tag}`,
    prerelease: false,
  }
  const older = { ...current, id: 1, tag_name: 'v0.1.0', body: '旧版说明', published_at: '2026-01-01T01:02:03Z', prerelease: true }
  let nearEnd: () => void

  beforeEach(() => {
    vi.stubGlobal('IntersectionObserver', class {
      constructor(private readonly callback: (entries: { isIntersecting: boolean }[]) => void) {}
      observe(el: HTMLElement) {
        if (el.getAttribute('aria-live') === 'polite')
          nearEnd = () => this.callback([{ isIntersecting: true }])
      }

      disconnect() {}
    })
  })

  it('shows the complete safe body on manual entry and retries a failed page without closing the current row', async () => {
    const load = vi.spyOn(releases, 'loadReleasePage')
      .mockResolvedValueOnce({ items: [current], more: true })
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({ items: [current, older], more: false })
    const root = mountPreferences({ section: ['releases'] })
    const notes = await findByRole(root, 'article', { name: `${tag} 发布说明` })
    expect(notes.querySelector('code')?.textContent).toBe('文件')
    expect([...notes.querySelectorAll('h4')].map(el => el.textContent)).toEqual(['改动', '安装与升级'])
    expect([...notes.querySelectorAll('a')].map(el => el.href)).toEqual(['https://github.com/example/project', current.html_url])
    expect(notes.querySelector('script,img')).toBeNull()
    const row = getByRole(root, 'button', { name: tag })
    row.focus()
    nearEnd()
    const retry = await findByRole(root, 'button', { name: '重试' })
    expect(notes.isConnected).toBe(true)
    expect(document.activeElement).toBe(row)
    retry.click()
    const previous = await findByRole(root, 'button', { name: older.tag_name })
    expect(previous.textContent).toContain('预发布')
    expect(root.textContent).toContain('已显示全部 2 个版本')
    expect(load.mock.calls.map(call => call[0])).toEqual([1, 2, 2])
    expect(row.getAttribute('aria-expanded')).toBe('true')
    previous.click()
    await nextTick()
    expect(row.getAttribute('aria-expanded')).toBe('false')
    expect(root.textContent).toContain('旧版说明')
    previous.click()
    await nextTick()
    expect(queryByRole(root, 'article')).toBeNull()
  })

  it('keeps the release shifted onto the next page when reopening refreshed history', async () => {
    const store = new Map<string, unknown>()
    vi.spyOn(dataCache, 'get').mockImplementation(async (ns, key) => store.get(`${ns}:${key}`) as never)
    vi.spyOn(dataCache, 'set').mockImplementation(async (ns, key, value) => {
      store.set(`${ns}:${key}`, value)
    })
    const oldest = { ...older, id: 3, tag_name: 'v0.0.1', published_at: '2025-12-01T00:00:00Z' }
    const latest = { ...current, id: 4, tag_name: 'v9.0.0', published_at: '2026-01-03T00:00:00Z' }
    const headers = { link: '<2>; rel="next"' }
    const get = vi.spyOn(GMRequest.prototype, 'get')
      .mockResolvedValueOnce(Response.json([current, older], { headers }))
      .mockResolvedValueOnce(Response.json([oldest]))
      .mockResolvedValueOnce(Response.json([latest, current], { headers }))
      .mockResolvedValueOnce(Response.json([older, oldest]))
    const root = mountPreferences({ section: ['releases'] })
    await findByRole(root, 'button', { name: tag })
    nearEnd()
    await findByText(root, '已显示全部 3 个版本')
    getByRole(root, 'button', { name: '刷新' }).click()
    await findByText(root, '已刷新')
    apps.splice(0).forEach(app => app.unmount())

    const reopened = mountPreferences({ section: ['releases'] })
    await findByRole(reopened, 'button', { name: latest.tag_name })
    expect(get).toHaveBeenCalledTimes(3)
    nearEnd()
    await findByText(reopened, /已显示全部/)
    expect(rowLabels(getSection(reopened, '发布版本'))).toEqual([latest.tag_name, tag, older.tag_name, oldest.tag_name])
    expect(get).toHaveBeenCalledTimes(4)
  })

  it('retries an initial failure, expands the previous release from the update dialog and preserves it on refresh failure', async () => {
    vi.spyOn(releases, 'loadReleasePage')
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({ items: [current, older], more: false })
      .mockRejectedValueOnce(new Error('offline'))
    openPreviousRelease()
    const root = mountPreferences({ section: ['releases'] })
    const retry = await findByRole(root, 'button', { name: '重试' })
    expect(getByRole(root, 'link', { name: 'GitHub Releases' }).getAttribute('href')).toBe(`${PKG.homepage}/releases`)
    retry.click()
    const notes = await findByRole(root, 'article', { name: 'v0.1.0 发布说明' })
    getByRole(root, 'button', { name: '刷新' }).click()
    await findByRole(root, 'button', { name: '重试' })
    expect(root.textContent).toContain('刷新失败，已保留上次内容')
    expect(notes.isConnected).toBe(true)
  })

  it('shows rolling preview release cleanly for stable users without mislabeling it as current', async () => {
    const preview = {
      id: 99,
      tag_name: 'preview',
      draft: false as const,
      prerelease: true,
      body: '当前预览版本为 `v2.3.2-canary.42`',
      published_at: '2025-12-01T00:00:00Z',
      updated_at: '2026-01-05T00:00:00Z',
      html_url: `${PKG.homepage}/releases/tag/preview`,
    }
    vi.spyOn(releases, 'loadReleasePage').mockResolvedValueOnce({
      items: [preview, current, older],
      more: false,
    })

    const root = mountPreferences({ section: ['releases'] })
    await findByRole(root, 'article', { name: `${tag} 发布说明` })
    const previewRow = getByRole(root, 'button', { name: '预览版' })
    const stableRow = getByRole(root, 'button', { name: tag })
    const previewTime = previewRow.querySelector('time')

    expect(previewRow.textContent).toContain('预发布')
    expect(previewTime?.getAttribute('datetime')).toBe(preview.updated_at)
    expect(previewTime?.textContent).toBe(dayjs(preview.updated_at).format('YYYY.MM.DD'))
    expect(previewRow.textContent).not.toContain('当前版本')
    expect(previewRow.textContent).not.toContain('当前通道')
    expect(stableRow.textContent).toContain('当前版本')
  })

  it('pins and expands the rolling preview release when it lives on a later page for preview users and deduplicates on scroll', async () => {
    userscript.version = '2.3.2-canary.42'
    const preview = {
      id: 99,
      tag_name: 'preview',
      draft: false as const,
      prerelease: true,
      body: '当前预览版本为 `v2.3.2-canary.42`',
      published_at: '2025-12-01T00:00:00Z',
      updated_at: '2026-01-05T00:00:00Z',
      html_url: `${PKG.homepage}/releases/tag/preview`,
    }
    const loadPage = vi.spyOn(releases, 'loadReleasePage')
      .mockResolvedValueOnce({ items: [current, older], more: true })
      .mockResolvedValueOnce({ items: [preview], more: false })
    const loadPreview = vi.spyOn(releases, 'loadPreviewRelease').mockResolvedValueOnce(preview)

    const root = mountPreferences({ section: ['releases'] })
    const notes = await findByRole(root, 'article', { name: '预览版 发布说明' })
    expect(notes.textContent).toContain('v2.3.2-canary.42')
    expect(loadPreview).toHaveBeenCalledWith(false)
    expect(rowLabels(getSection(root, '发布版本'))).toEqual(['预览版', tag, older.tag_name])

    nearEnd()
    await findByText(root, '已显示全部 3 个版本')
    expect(loadPage).toHaveBeenCalledTimes(2)
    expect(rowLabels(getSection(root, '发布版本'))).toEqual(['预览版', tag, older.tag_name])
  })

  it('marks and expands the rolling preview release as current channel when running a canary preview build', async () => {
    userscript.version = '2.3.2-canary.42'
    const preview = {
      id: 99,
      tag_name: 'preview',
      draft: false as const,
      prerelease: true,
      body: '当前预览版本为 `v2.3.2-canary.42`',
      published_at: '2025-12-01T00:00:00Z',
      updated_at: '2026-01-05T00:00:00Z',
      html_url: `${PKG.homepage}/releases/tag/preview`,
    }
    vi.spyOn(releases, 'loadReleasePage').mockResolvedValueOnce({
      items: [preview, current, older],
      more: false,
    })

    const root = mountPreferences({ section: ['releases'] })
    const notes = await findByRole(root, 'article', { name: '预览版 发布说明' })
    expect(notes.textContent).toContain('v2.3.2-canary.42')

    const previewRow = getByRole(root, 'button', { name: '预览版' })
    const stableRow = getByRole(root, 'button', { name: tag })
    expect(previewRow.textContent).toContain('当前通道')
    expect(previewRow.textContent).toContain('预发布')
    expect(previewRow.textContent).not.toContain('当前版本')
    expect(stableRow.textContent).not.toContain('当前版本')
  })

  it('skips rolling preview release when opening the previous release from the stable update dialog', async () => {
    const olderPreview = {
      id: 99,
      tag_name: 'preview',
      draft: false as const,
      prerelease: true,
      body: '旧预览版',
      published_at: '2026-01-01T12:00:00Z',
      updated_at: '2026-01-01T12:00:00Z',
      html_url: `${PKG.homepage}/releases/tag/preview`,
    }
    vi.spyOn(releases, 'loadReleasePage').mockResolvedValueOnce({
      items: [current, olderPreview, older],
      more: false,
    })

    openPreviousRelease()
    const root = mountPreferences({ section: ['releases'] })
    await findByRole(root, 'article', { name: 'v0.1.0 发布说明' })
  })
})
