// @vitest-environment jsdom

import type { VNode } from 'vue'
import type { PreferenceSection } from '../sections'
import { ModalHost, PopupHost } from '@115master/ui'
import { findByRole, findByText, getByLabelText, getByRole, queryByRole } from '@testing-library/dom'
import dayjs from 'dayjs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, Fragment, h, nextTick, ref } from 'vue'
import PKG from '@/../package.json'
import { createLocalizedModalService } from '@/app/modal'
import * as releases from '@/components/Releases/releases'
import { SponsorDialog } from '@/components/Sponsor'
import { stateEvent, version } from '@/magnetHelper/channel'
import { DEFAULT_JAV_ORIGINS } from '@/preferences/jav'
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

vi.mock('@/components/FileBroswer/useFileBrowserDialog', () => ({ useFileBrowserDialog: () => ({ pick: vi.fn() }) }))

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
    expect(sectionLabels.indexOf('入口')).toBe(0)
    expect(sectionLabels.indexOf('显示与浏览')).toBe(1)

    const entrySection = getSection(root, '入口')
    const toggle = getCheckboxInSection(entrySection, '打开 115 网盘默认进入 115Master')
    expect(toggle.id).toBe('pref-default-open-master')
    expect(toggle.checked).toBe(false)

    const help = { name: '默认进入 115Master 帮助' }
    const helpText = '仅对 115 网盘主页生效，不影响活动页、设置页等其他页面。可随时从侧栏左下角返回官方页。'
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
      getCheckboxInSection(getSection(remounted, '入口'), '打开 115 网盘默认进入 115Master').checked,
    ).toBe(true)
  })

  it('keeps the entry help visible inside mobile preferences', async () => {
    stubViewport(false)
    stubDialogMethods()
    usePreferencesDialog()(['display'])
    const root = mountContent(() => h(PreferencesDialog))
    const preferences = await findByRole(root, 'dialog', { name: '显示与浏览' })
    const help = { name: '默认进入 115Master 帮助' }

    getByRole(preferences, 'button', help).click()
    const panel = await findByRole(root, 'dialog', help)
    expect(panel.textContent).toContain('仅对 115 网盘主页生效')
  })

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
      { section: player, title: '播放页展示影片信息帮助', text: '优先显示同目录的同名 NFO，单视频目录也支持 movie.nfo。\n可按文件名匹配 JavDB、JavBus。启用 TMDB 后可按片名和年份或电影 ID 查询。\n配置后，StashDB 和 ThePornDB 优先按番号查询。没有番号或未匹配时，再按视频指纹查询。' },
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

const javDBHome = '<div class="movie-list"><div class="item"><a href="/demo">示例影片</a></div></div>'
const javBusHome = '<a class="movie-box" href="/demo">示例影片</a>'

function editOrigin(input: HTMLInputElement, value: string) {
  input.value = value
  input.dispatchEvent(new Event('input', { bubbles: true }))
  return nextTick()
}

it('在影片外部源分别显示 JavDB、JavBus、StashDB 和 ThePornDB，并独立更新影片源状态', async () => {
  let resolveJavDB!: (response: Response) => void
  const get = vi.spyOn(GMRequest.prototype, 'get')
    .mockReturnValueOnce(new Promise(resolve => resolveJavDB = resolve))
    .mockRejectedValue(new Error('示例网络错误'))
  const root = mountPreferences({ section: ['sources'] })
  const javDB = getByRole(root, 'region', { name: 'JavDB' })
  const javBus = getByRole(root, 'region', { name: 'JavBus' })
  const stashDB = getByRole(root, 'region', { name: 'StashDB' })
  const thePornDB = getByRole(root, 'region', { name: 'ThePornDB' })
  expect(getByRole<HTMLInputElement>(javDB, 'textbox', { name: '主站地址' }).value).toBe(DEFAULT_JAV_ORIGINS.JavDB)
  expect(getByRole<HTMLInputElement>(javBus, 'textbox', { name: '主站地址' }).value).toBe(DEFAULT_JAV_ORIGINS.JavBus)
  expect(getByRole(stashDB, 'textbox', { name: 'Endpoint' })).toBeTruthy()
  expect(getByRole(stashDB, 'button', { name: '保存' })).toBeTruthy()
  expect(stashDB.closest('form')?.nextElementSibling).toBe(thePornDB.closest('form'))
  expect(getByLabelText<HTMLInputElement>(thePornDB, 'API Key').type).toBe('password')
  expect(getByRole(thePornDB, 'button', { name: '保存' })).toBeTruthy()
  expect(root.textContent).not.toContain('内置')

  expect(get).toHaveBeenCalledTimes(2)
  for (const [url, options] of get.mock.calls) {
    expect(new URL(url).pathname).toBe('/')
    expect(options).toMatchObject({ cache: 'no-cache', credentials: 'omit', redirect: 'follow' })
    expect(options?.signal?.aborted).toBe(false)
  }
  await nextTick()
  expect(getByRole(javDB, 'status').textContent).toBe('检测中')
  expect(getByRole(javBus, 'status').textContent).toBe('检测中')
  await vi.waitFor(() => expect(getByRole(javBus, 'status').textContent).toBe('未连接'))
  expect(getByRole(javDB, 'status').textContent).toBe('检测中')
  resolveJavDB(new Response(javDBHome))
  await vi.waitFor(() => expect(getByRole(javDB, 'status').textContent).toBe('已连接'))
})

it.each([
  ['非成功响应', javBusHome, 503],
  ['拦截页', '<a class="movie-box">需要验证</a>', 200],
])('影片源收到%s时显示未连接', async (_, html, status) => {
  vi.spyOn(GMRequest.prototype, 'get')
    .mockResolvedValueOnce(new Response(javDBHome))
    .mockResolvedValueOnce(new Response(html, { status }))
    .mockRejectedValue(new Error('示例网络错误'))
  const root = mountPreferences({ section: ['sources'] })
  const javBus = getByRole(root, 'region', { name: 'JavBus' })

  await vi.waitFor(() => expect(getByRole(javBus, 'status').textContent).toBe('未连接'))
})

it('离开影片外部源会取消检查，返回时重新检查两个影片源', async () => {
  let resolvePrevious!: (response: Response) => void
  const previous = new Promise<Response>(resolve => resolvePrevious = resolve)
  const get = vi.spyOn(GMRequest.prototype, 'get').mockImplementation(url =>
    url === DEFAULT_JAV_ORIGINS.JavDB ? previous : new Promise(() => {}),
  )
  const section = ref<PreferenceSection>(['display'])
  const root = mountContent(() => h(PreferencesContent, {
    'section': section.value,
    'onUpdate:section': next => section.value = next,
  }))
  const nav = getNav(root, '偏好设置分类')
  expect(get).not.toHaveBeenCalled()

  getByRole(nav, 'button', { name: '影片外部源' }).click()
  await nextTick()
  expect(get).toHaveBeenCalledTimes(2)
  getByRole(nav, 'button', { name: '显示与浏览' }).click()
  await nextTick()
  expect(queryByRole(root, 'region', { name: 'JavDB' })).toBeNull()
  for (const [, options] of get.mock.calls)
    expect(options?.signal?.aborted).toBe(true)

  get.mockImplementation(url =>
    url === DEFAULT_JAV_ORIGINS.JavBus ? Promise.resolve(new Response(javBusHome)) : new Promise(() => {}),
  )
  getByRole(nav, 'button', { name: '影片外部源' }).click()
  await nextTick()
  expect(get).toHaveBeenCalledTimes(4)
  resolvePrevious(new Response(javDBHome))
  const javBus = getByRole(root, 'region', { name: 'JavBus' })
  await vi.waitFor(() => expect(getByRole(javBus, 'status').textContent).toBe('已连接'))
  expect(getByRole(getByRole(root, 'region', { name: 'JavDB' }), 'status').textContent).toBe('检测中')
})

it('编辑只取消当前来源的检测，测试草稿后可保存并沿用检测结果', async () => {
  const draft = 'https://javdb.example.test:8443'
  let resolvePrevious!: (response: Response) => void
  const get = vi.spyOn(GMRequest.prototype, 'get')
    .mockReturnValueOnce(new Promise(resolve => resolvePrevious = resolve))
    .mockResolvedValueOnce(new Response(javBusHome))
    .mockResolvedValueOnce(new Response(javDBHome))
    .mockRejectedValue(new Error('示例网络错误'))
  const root = mountPreferences({ section: ['sources'] })
  const javDB = getByRole(root, 'region', { name: 'JavDB' })
  const javBus = getByRole(root, 'region', { name: 'JavBus' })
  const input = getByRole<HTMLInputElement>(javDB, 'textbox', { name: '主站地址' })

  await editOrigin(input, 'https://j')
  await editOrigin(input, `${draft}/`)
  expect(get).toHaveBeenCalledTimes(2)
  expect(get.mock.calls[0]?.[1]?.signal?.aborted).toBe(true)
  expect(get.mock.calls[1]?.[1]?.signal?.aborted).toBe(false)
  expect(queryByRole(javDB, 'status')).toBeNull()

  getByRole(javDB, 'button', { name: '测试连接' }).click()
  expect(new URL(get.mock.calls[2]![0]).origin).toBe(draft)
  await vi.waitFor(() => expect(getByRole(javDB, 'status').textContent).toBe('已连接'))
  expect(getByRole(javBus, 'status').textContent).toBe('已连接')
  expect(userSettings.value.javOrigins).toEqual(DEFAULT_JAV_ORIGINS)

  resolvePrevious(new Response(null, { status: 503 }))
  await Promise.resolve()
  await nextTick()
  expect(getByRole(javDB, 'status').textContent).toBe('已连接')

  getByRole(javDB, 'button', { name: '保存' }).click()
  await nextTick()
  expect(input.value).toBe(draft)
  expect(javDB.closest('form')?.textContent).toContain('主站地址已保存。')
  expect(userSettings.value.javOrigins).toEqual({ ...DEFAULT_JAV_ORIGINS, JavDB: draft })
  expect(JSON.parse(localStorage.getItem('115Master_user_settings')!)).toMatchObject({ javOrigins: { JavDB: draft } })
  expect(get).toHaveBeenCalledTimes(3)
})

it('打开页面会检测已保存地址，恢复默认只更改草稿，保存后检测默认地址', async () => {
  const saved = 'https://javbus.example.test'
  expect(userSettings.saveJavOrigin('JavBus', saved)).toBe(true)
  const get = vi.spyOn(GMRequest.prototype, 'get')
    .mockResolvedValueOnce(new Response(javDBHome))
    .mockResolvedValueOnce(new Response(javBusHome))
    .mockRejectedValue(new Error('示例网络错误'))
  const root = mountPreferences({ section: ['sources'] })
  const javBus = getByRole(root, 'region', { name: 'JavBus' })
  const input = getByRole<HTMLInputElement>(javBus, 'textbox', { name: '主站地址' })
  expect(input.value).toBe(saved)
  expect(new URL(get.mock.calls[1]![0]).origin).toBe(saved)

  getByRole(javBus, 'button', { name: '恢复默认主站地址' }).click()
  await nextTick()
  expect(input.value).toBe(DEFAULT_JAV_ORIGINS.JavBus)
  expect(userSettings.value.javOrigins.JavBus).toBe(saved)
  expect(get).toHaveBeenCalledTimes(2)

  getByRole(javBus, 'button', { name: '保存' }).click()
  expect(userSettings.value.javOrigins).toEqual(DEFAULT_JAV_ORIGINS)
  expect(new URL(get.mock.calls[2]![0]).origin).toBe(DEFAULT_JAV_ORIGINS.JavBus)
  await vi.waitFor(() => expect(getByRole(javBus, 'status').textContent).toBe('未连接'))
  expect(javBus.closest('form')?.textContent).toContain('主站地址已保存。')
})

it('主站地址无效或保存失败时保留草稿且不检测', async () => {
  const get = vi.spyOn(GMRequest.prototype, 'get')
    .mockResolvedValueOnce(new Response(javDBHome))
    .mockResolvedValueOnce(new Response(javBusHome))
    .mockRejectedValue(new Error('示例网络错误'))
  const root = mountPreferences({ section: ['sources'] })
  const javDB = getByRole(root, 'region', { name: 'JavDB' })
  const input = getByRole<HTMLInputElement>(javDB, 'textbox', { name: '主站地址' })
  const test = getByRole(javDB, 'button', { name: '测试连接' })
  const save = getByRole(javDB, 'button', { name: '保存' })
  const origin = 'https://javdb.example.test'

  await editOrigin(input, `${origin}/demo`)
  test.click()
  await nextTick()
  expect(input.getAttribute('aria-invalid')).toBe('true')
  await editOrigin(input, 'javdb.example.test')
  expect(input.hasAttribute('aria-invalid')).toBe(false)
  save.click()
  await nextTick()
  expect(input.getAttribute('aria-invalid')).toBe('true')
  expect(get).toHaveBeenCalledTimes(2)
  expect(userSettings.value.javOrigins).toEqual(DEFAULT_JAV_ORIGINS)

  await editOrigin(input, `${origin}/`)
  vi.spyOn(Storage.prototype, 'setItem').mockImplementationOnce(() => {
    throw new Error('示例写入错误')
  })
  save.click()
  expect((await findByRole(root, 'alert')).textContent).toContain('无法保存主站地址')
  expect(input.value).toBe(`${origin}/`)
  expect(userSettings.value.javOrigins).toEqual(DEFAULT_JAV_ORIGINS)
  expect(get).toHaveBeenCalledTimes(2)
})

describe('preferences navigation rows', () => {
  it('renders the mobile root menu as ActionRow buttons inside a FieldGroup', () => {
    stubViewport(false)
    const onUpdate = vi.fn()
    const root = mountPreferences({ 'section': null, 'onUpdate:section': onUpdate })
    const nav = getNav(root, '偏好设置分类')

    expect(nav.querySelector('.ui-field-group')).not.toBeNull()
    const rows = [...nav.querySelectorAll<HTMLButtonElement>('button.ui-action-row')]
    expect(rowLabels(nav)).toEqual(['账号', '显示与浏览', '搜索', '缓存空间', '磁力助手', '播放器', '影片外部源', '发布日志', '关于'])
    expect(rows.every(row => row.closest('.ui-field-group__body'))).toBe(true)

    rows.forEach(row => row.click())
    expect(onUpdate.mock.calls.map(([section]) => section)).toEqual([
      ['account'],
      ['display'],
      ['search'],
      ['cache'],
      ['magnet'],
      ['player'],
      ['sources'],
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
      ['player', 'shortcuts'],
    ])
  })

  it('点击应用版本行在新标签页查看所有发布版本', () => {
    const root = mountPreferences({ section: ['about'] })
    const link = getByRole(getSection(root, '应用信息'), 'link', { name: /查看所有版本/ })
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
    const section = getSection(root, '应用信息')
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
    const section = getSection(root, '应用信息')

    expect(queryByRole(section, 'link', { name: /切回正式版/ })).toBeNull()
    expect(section.textContent).not.toContain('当前处于预览版通道')
  })

  it('预览版关于页展示通道状态并提供切回正式版直链', () => {
    userscript.version = '2.3.2-canary.42'
    const root = mountPreferences({ section: ['about'] })
    const section = getSection(root, '应用信息')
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
      '显示与浏览',
      '搜索',
      '缓存空间',
      '磁力助手',
      '播放器',
      '播放',
      '控制栏',
      '快捷键',
      '影片外部源',
      '发布日志',
      '关于',
    ])
    const player = buttons[5]!
    expect(player.getAttribute('aria-expanded')).toBe('true')
    expect(buttons[7]!.getAttribute('aria-current')).toBe('page')

    buttons[1]!.click()
    player.click()
    buttons[8]!.click()
    buttons[9]!.click()
    expect(onUpdate.mock.calls.map(([section]) => section)).toEqual([
      ['display'],
      ['player', 'play'],
      ['player', 'shortcuts'],
      ['sources'],
    ])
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

it('pR 测试版从当前偏好页下载内置助手包，下载后仍等待助手实际响应', async () => {
  vi.useFakeTimers()
  const href = 'data:application/zip;base64,UEsDBA=='
  vi.stubEnv('MAGNET_INSTALL_URL', href)
  try {
    const root = mountPreferences({ section: ['magnet'] })
    await vi.advanceTimersByTimeAsync(2100)
    const link = getByRole(root, 'link', { name: '下载助手 ZIP' })
    expect(link.getAttribute('href')).toBe(href)
    expect(link.getAttribute('download')).toBe('115master-magnet.zip')
    expect(link.hasAttribute('target')).toBe(false)
    expect(root.textContent).toContain('导入 ZIP 并确认安装')
    link.addEventListener('click', event => event.preventDefault())
    link.click()
    await nextTick()
    expect(root.textContent).toContain('未检测到助手')
  }
  finally {
    vi.unstubAllEnvs()
    vi.useRealTimers()
  }
})

it('助手页等待慢注入，展示实际版本并区分不兼容，重检超时后只提供构建内的下载地址', async () => {
  vi.useFakeTimers()
  const href = 'https://example.test/115master-magnet.user.js'
  vi.stubEnv('MAGNET_INSTALL_URL', href)
  try {
    const root = mountPreferences({ section: ['magnet'] })
    const report = (protocol = version) => document.dispatchEvent(new CustomEvent(stateEvent, {
      detail: JSON.stringify({ version: protocol, release: '2.4.1-pr.123.1', supported: true, installer: 'https://wrong.test/' }),
    }))
    await vi.advanceTimersByTimeAsync(1200)
    expect(root.textContent).toContain('正在检测')
    expect(root.querySelector('a')).toBeNull()
    report()
    await nextTick()
    expect(root.textContent).toContain('2.4.1-pr.123.1')
    expect(root.textContent).toContain('已安装')
    expect(root.querySelector('a')).toBeNull()
    report(1)
    await nextTick()
    expect(root.textContent).toContain('版本不兼容')
    expect(root.querySelector('a')?.href).toBe(href)
    getByRole(root, 'button', { name: '重新检测' }).click()
    await vi.advanceTimersByTimeAsync(2100)
    expect(root.textContent).toContain('未检测到助手')
    expect(root.querySelector('a')?.href).toBe(href)
    window.dispatchEvent(new Event('focus'))
    await vi.advanceTimersByTimeAsync(200)
    const frame = document.querySelector('iframe')!
    const nonce = new URL(frame.src).searchParams.get('magnet-probe')
    const data = { release: '2.5.0', supported: true, version, nonce }
    const origin = 'https://115.com'
    window.dispatchEvent(new MessageEvent('message', { source: window, origin, data }))
    await nextTick()
    expect(root.textContent).not.toContain('2.5.0')
    window.dispatchEvent(new MessageEvent('message', { source: frame.contentWindow, origin, data }))
    await nextTick()
    expect(root.textContent).toContain('已安装')
    expect(root.textContent).toContain('v2.5.0')
    expect(frame.isConnected).toBe(false)
  }
  finally {
    vi.unstubAllEnvs()
    vi.useRealTimers()
  }
})

it.each(['磁力', 'Magnet', 'ED2K', '离线下载'])('偏好设置搜索 %s 定位磁力助手', async (term) => {
  const onUpdate = vi.fn()
  const root = mountPreferences({ 'section': ['display'], 'onUpdate:section': onUpdate })
  const input = getByLabelText(root, '搜索偏好设置') as HTMLInputElement
  input.value = term
  input.dispatchEvent(new Event('input'))
  await nextTick()
  const nav = getNav(root, '偏好设置分类')
  getByRole(nav, 'button', { name: '磁力助手' }).click()
  expect(onUpdate).toHaveBeenCalledWith(['magnet'])
})
