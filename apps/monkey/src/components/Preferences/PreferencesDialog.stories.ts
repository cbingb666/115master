import type { PreferenceSection } from './sections'
import { Button } from '@115master/ui'
import { createPinia, disposePinia } from 'pinia'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { playerCoreMetadata } from 'virtual:player-core-metadata'
import { getCurrentInstance, onBeforeUnmount } from 'vue'
import { DRIVE_LIST_MODE_KEY } from '@/hooks/useDriveListMode'
import { usePlayerPreferences } from '@/hooks/usePlayerPreferences'
import { drive115 } from '@/utils/drive115Instance'
import { userSettings } from '@/utils/userSettings'
import preview from '../../../.storybook/preview'
import { closePreferencesDialog, resetPreferencesDialog, usePreferencesDialog } from './dialog'
import { PreferencesDialog } from './PreferencesDialog'

type AccountScenario = 'normal' | 'permanent' | 'statistics-error'

const meta = preview.type<{ args: { section: PreferenceSection, accountScenario: AccountScenario } }>().meta({
  title: 'App/PreferencesDialog',
  component: PreferencesDialog,
  tags: ['autodocs', 'test'],
  args: { section: ['appearance'], accountScenario: 'normal' },
  parameters: {
    controls: { disable: true },
    docs: {
      description: {
        component: '应用偏好设置。桌面使用独立头部与分栏滚动，移动端保留逐级导航；关闭后焦点回到入口。',
      },
    },
  },
  beforeEach() {
    const savedDebugMode = userSettings.value.debugMode
    userSettings.value.debugMode = false
    const savedSearchLimit = userSettings.value.searchHistoryLimit
    const savedSearchHistory = userSettings.value.searchHistory
    userSettings.value.searchHistoryLimit = 10
    userSettings.value.searchHistory = []
    const savedTheme = userSettings.value.theme
    const savedMotion = userSettings.value.motion
    userSettings.value.motion = 'system'
    const savedPageSize = localStorage.getItem('115Master_file_page_size')
    localStorage.removeItem('115Master_file_page_size')
    const savedLoadMode = localStorage.getItem(DRIVE_LIST_MODE_KEY)
    userSettings.value.theme = 'system'
    localStorage.setItem(DRIVE_LIST_MODE_KEY, 'pagination')
    return () => {
      userSettings.value.debugMode = savedDebugMode
      userSettings.value.searchHistoryLimit = savedSearchLimit
      userSettings.value.searchHistory = savedSearchHistory
      userSettings.value.theme = savedTheme
      userSettings.value.motion = savedMotion
      if (savedPageSize === null)
        localStorage.removeItem('115Master_file_page_size')
      else
        localStorage.setItem('115Master_file_page_size', savedPageSize)
      if (savedLoadMode === null)
        localStorage.removeItem(DRIVE_LIST_MODE_KEY)
      else
        localStorage.setItem(DRIVE_LIST_MODE_KEY, savedLoadMode)
    }
  },
  render: args => ({
    components: { Button, PreferencesDialog },
    setup() {
      const pinia = createPinia()
      getCurrentInstance()?.appContext.app.use(pinia)
      const getUserAq = drive115.user.getUserAq
      const getFilesIndexInfo = drive115.file.getFilesIndexInfo
      drive115.file.getFilesIndexInfo = async () => {
        if (args.accountScenario === 'statistics-error')
          throw new Error('容量信息暂不可用')
        return {
          state: true,
          code: 0,
          message: '',
          data: {
            space_info: {
              all_total: { size: 2 * 1024 ** 4, size_format: '2 TB' },
              all_use: { size: 1.25 * 1024 ** 4, size_format: '1.25 TB' },
              all_remain: { size: 0.75 * 1024 ** 4, size_format: '0.75 TB' },
            },
          },
        }
      }
      drive115.user.getUserAq = async () => {
        if (args.section[0] === 'account') {
          return {
            state: true,
            code: 0,
            message: '',
            data: {
              uid: 100001,
              uname: '演示用户',
              gender: '',
              location_birth: '',
              location: '',
              blood_type: '',
              birthday: '',
              vip: {
                is_vip: true,
                is_global_vip: true,
                is_forever: args.accountScenario === 'permanent',
                vip: true,
                desc: args.accountScenario === 'permanent' ? '永久会员' : 'VIP 用户',
                expire: '',
                expire_str: args.accountScenario === 'permanent' ? '' : '2031-11-16',
                mark: 0,
                mark3: 0,
              },
              face: { face_l: '', face_m: '', face_s: '' },
              lianghao: 0,
              daren: 0,
              level: { rank: 0, space_rank: 1, rank_score: 0 },
            },
          }
        }
        throw new Error('演示账号信息暂不可用')
      }
      const preferences = usePlayerPreferences()
      const savedPreferences = preferences.value
      preferences.value = {
        ...savedPreferences,
        showFileActions: true,
        showSearch: true,
        showMagnetDownload: true,
        showUploadTasks: true,
        autoPlay: true,
        autoPlayNext: true,
        longPressPlaybackRate: 3,
        seekSeconds: 5,
        highSpeedSeekSeconds: 30,
        percentageSeek: 10,
        autoLoadThumbnails: true,
        thumbnailsSamplingInterval: 60,
        shortcutsPreference: { actionKeyBindings: {} },
      }
      const open = usePreferencesDialog()
      onBeforeUnmount(() => {
        closePreferencesDialog()
        resetPreferencesDialog()
        drive115.user.getUserAq = getUserAq
        drive115.file.getFilesIndexInfo = getFilesIndexInfo
        disposePinia(pinia)
        preferences.value = savedPreferences
      })
      return { show: () => open(args.section) }
    },
    template: `
      <div class="p-4">
        <Button @click="show">打开偏好设置</Button>
        <PreferencesDialog />
      </div>
    `,
  }),
})

export const Default = meta.story({ name: '外观设置' })

export const Account = Default.extend({
  name: '账号设置',
  args: { section: ['account'] },
})

export const PermanentAccount = Account.extend({
  name: '永久会员',
  args: { accountScenario: 'permanent' },
})

export const AccountStatisticsError = Account.extend({
  name: '账号统计暂不可用',
  args: { accountScenario: 'statistics-error' },
})

export const Cache = Default.extend({
  name: '缓存空间',
  args: { section: ['cache'] },
})

export const Files = Default.extend({
  name: '文件列表设置',
  args: { section: ['files'] },
})

export const Search = Default.extend({
  name: '搜索设置',
  args: { section: ['search'] },
})

export const Playback = Default.extend({
  name: '播放设置',
  args: { section: ['player', 'play'] },
})

export const Shortcuts = Default.extend({
  name: '快捷键设置',
  args: { section: ['player', 'shortcuts'] },
})

export const About = Default.extend({
  name: '关于',
  args: { section: ['about'] },
})

About.test('在关于页用键盘开启调试模式，关闭后重新打开偏好设置仍保留', async ({ canvasElement }) => {
  const body = within(canvasElement.ownerDocument.body)
  const open = within(canvasElement).getByRole('button', { name: '打开偏好设置' })
  await userEvent.click(open)
  const dialog = await body.findByRole('dialog')
  await waitFor(async () => {
    await expect(dialog).toBeVisible()
    await expect(dialog.getAnimations({ subtree: true }).some(animation => animation.playState === 'running')).toBe(false)
  })
  const canvas = within(dialog)
  const debugMode = canvas.getByRole('checkbox', { name: '调试模式' })
  await expect(debugMode).not.toBeChecked()
  debugMode.focus()
  await expect(debugMode).toHaveFocus()
  await userEvent.keyboard('[Space]')
  await expect(debugMode).toBeChecked()
  await userEvent.click(canvas.getByRole('button', { name: '关闭偏好设置' }))
  await waitFor(() => expect(body.queryByRole('dialog')).not.toBeInTheDocument())
  await userEvent.click(open)
  const reopened = within(await body.findByRole('dialog'))
  await expect(reopened.getByRole('checkbox', { name: '调试模式' })).toBeChecked()
  await userEvent.click(reopened.getByRole('checkbox', { name: '调试模式' }))
  await expect(reopened.getByRole('checkbox', { name: '调试模式' })).not.toBeChecked()
  await userEvent.click(reopened.getByRole('button', { name: '关闭偏好设置' }))
  await waitFor(() => expect(body.queryByRole('dialog')).not.toBeInTheDocument())
})

About.test('shows core versions and seven-character commit links on desktop and at 320px', async ({ canvasElement }) => {
  const { page } = await import('vitest/browser')
  const viewport = { width: window.innerWidth, height: window.innerHeight }
  const body = within(canvasElement.ownerDocument.body)
  try {
    for (const width of [960, 320]) {
      await page.viewport(width, 740)
      await userEvent.click(within(canvasElement).getByRole('button', { name: '打开偏好设置' }))
      const dialog = await body.findByRole('dialog')
      await waitFor(async () => {
        await expect(dialog).toBeVisible()
        await expect(dialog.getAnimations({ subtree: true }).some(animation => animation.playState === 'running')).toBe(false)
      })
      const canvas = within(dialog)
      const cores = canvas.getByRole('region', { name: '播放内核' })
      const info = within(cores)
      for (const name of ['Native', 'HLS.js', 'xgplayer-mp4', 'AvPlayer'])
        await expect(info.getByText(name, { exact: true })).toBeVisible()
      await expect(info.getByText('浏览器内置')).toBeVisible()
      await expect(info.getByText('含本地补丁')).toBeVisible()
      await expect(info.getByText('上游提交')).toBeVisible()
      await expect(info.getAllByRole('link')).toHaveLength(playerCoreMetadata.filter(core => core.commitUrl).length)
      for (const core of playerCoreMetadata) {
        await expect(info.getByText(`v${core.version}`, { exact: true })).toBeVisible()
        await expect(info.getByText(core.commit.slice(0, 7), { exact: true })).toHaveTextContent(/^[a-f0-9]{7}$/)
        if (!core.commitUrl) {
          await expect(info.queryByRole('link', { name: new RegExp(core.name) })).not.toBeInTheDocument()
          continue
        }
        const link = info.getByRole('link', { name: `${core.name} ${core.upstream ? '上游提交' : 'Commit'} ${core.commit.slice(0, 7)}` })
        await expect(link).toHaveTextContent(/^[a-f0-9]{7}$/)
        await expect(link).toHaveAttribute('href', core.commitUrl)
        await expect(link).toHaveAttribute('target', '_blank')
        await expect(link).toHaveAttribute('rel', 'noopener noreferrer')
        link.focus()
        await expect(link).toHaveFocus()
        const bounds = link.getBoundingClientRect()
        await expect(bounds.left).toBeGreaterThanOrEqual(0)
        await expect(bounds.right).toBeLessThanOrEqual(width)
      }
      await expect(cores.scrollWidth).toBeLessThanOrEqual(cores.clientWidth)
      await expect(dialog.scrollWidth).toBeLessThanOrEqual(dialog.clientWidth)
      await expect(canvas.getByRole('region', { name: '应用信息' })).toBeVisible()
      for (const name of ['GitHub 主页', '提交反馈', '赞助'])
        await expect(canvas.getByRole('link', { name })).toBeVisible()
      await userEvent.click(canvas.getByRole('button', { name: '关闭偏好设置' }))
      await waitFor(() => expect(body.queryByRole('dialog')).not.toBeInTheDocument())
    }
  }
  finally {
    await page.viewport(viewport.width, viewport.height)
  }
})

async function openAccountDialog(canvasElement: HTMLElement) {
  const body = within(canvasElement.ownerDocument.body)
  await userEvent.click(within(canvasElement).getByRole('button', { name: '打开偏好设置' }))
  const dialog = await body.findByRole('dialog')
  const canvas = within(dialog)
  await waitFor(async () => {
    await expect(dialog).toBeVisible()
    await expect(canvas.getAllByRole('region', { name: '网盘容量' })).toHaveLength(1)
    await expect(dialog.getAnimations({ subtree: true }).some(animation => animation.playState === 'running')).toBe(false)
  })
  return { canvas, dialog }
}

async function closeAccountDialog(dialog: HTMLElement) {
  const body = within(dialog.ownerDocument.body)
  await userEvent.click(within(dialog).getByRole('button', { name: '关闭偏好设置' }))
  await waitFor(() => expect(body.queryByRole('dialog')).not.toBeInTheDocument())
}

Account.test('shows account statistics and keeps logout reachable without horizontal overflow at 320px', async ({ canvasElement }) => {
  const { page } = await import('vitest/browser')
  const viewport = { width: window.innerWidth, height: window.innerHeight }
  try {
    await page.viewport(320, 740)
    const { canvas, dialog } = await openAccountDialog(canvasElement)
    const capacity = within(canvas.getByRole('region', { name: '网盘容量' }))
    for (const value of ['2 TB', '1.25 TB', '0.75 TB'])
      await expect(await capacity.findByText(value)).toBeVisible()
    await expect(capacity.getByRole('progressbar', { name: '网盘容量使用情况' })).toBeVisible()
    await expect(canvas.getByText('VIP 用户')).toBeVisible()
    await expect(canvas.queryByRole('region', { name: '云下载配额' })).not.toBeInTheDocument()

    const logout = canvas.getByRole('button', { name: '退出登录' })
    logout.focus()
    await waitFor(async () => {
      await expect(logout).toHaveFocus()
      const bounds = logout.getBoundingClientRect()
      await expect(bounds.top).toBeGreaterThanOrEqual(0)
      await expect(bounds.bottom).toBeLessThanOrEqual(window.innerHeight)
      await expect(dialog.scrollWidth).toBeLessThanOrEqual(dialog.clientWidth)
    })
    await expect(capacity.getByText('1.25 TB')).toBeInTheDocument()
    await closeAccountDialog(dialog)
  }
  finally {
    await page.viewport(viewport.width, viewport.height)
  }
})

PermanentAccount.test('shows permanent membership without an expiry row', async ({ canvasElement }) => {
  const { canvas, dialog } = await openAccountDialog(canvasElement)
  await expect(canvas.getByText('永久会员')).toBeVisible()
  await expect(canvas.queryByText('会员到期')).not.toBeInTheDocument()
  await closeAccountDialog(dialog)
})

AccountStatisticsError.test('keeps the profile visible and offers a retry for unavailable capacity', async ({ canvasElement }) => {
  const { canvas, dialog } = await openAccountDialog(canvasElement)
  const capacity = within(canvas.getByRole('region', { name: '网盘容量' }))
  await expect(canvas.getByText('演示用户')).toBeVisible()
  await expect(canvas.getByText('VIP 用户')).toBeVisible()
  await waitFor(async () => {
    await expect(capacity.getByRole('status')).toHaveTextContent('暂不可用')
  })
  await expect(capacity.getByRole('button', { name: '重新加载网盘容量' })).toBeVisible()
  await closeAccountDialog(dialog)
})

Default.test('switches desktop sections and returns focus after closing', async ({ canvasElement }) => {
  const { page } = await import('vitest/browser')
  const viewport = { width: window.innerWidth, height: window.innerHeight }
  const body = within(canvasElement.ownerDocument.body)
  try {
    await page.viewport(1024, 800)
    const trigger = within(canvasElement).getByRole('button', { name: '打开偏好设置' })
    await userEvent.click(trigger)
    const dialog = await body.findByRole('dialog', { name: '偏好设置' })
    const canvas = within(dialog)
    await expect(canvas.getAllByRole('heading', { name: '偏好设置' })).toHaveLength(1)
    await waitFor(() => expect(canvas.getByRole('combobox', { name: '主题' })).toBeVisible())
    const navigation = within(canvas.getByRole('navigation', { name: '偏好设置分类' }))
    await userEvent.click(navigation.getByRole('button', { name: '缓存空间' }))
    await waitFor(() => expect(canvas.getByRole('region', { name: '缓存概览' })).toBeVisible())
    await expect(canvas.getByText('图片与封面')).toBeVisible()
    await waitFor(() => expect(canvas.queryByText('正在统计…')).not.toBeInTheDocument())
    await userEvent.click(navigation.getByRole('button', { name: '文件列表' }))
    await waitFor(() => expect(canvas.getByRole('combobox', { name: '加载方式' })).toBeVisible())
    await userEvent.click(navigation.getByRole('button', { name: '播放器' }))
    await userEvent.click(navigation.getByRole('button', { name: '控制栏' }))
    const fileActions = await canvas.findByRole('checkbox', { name: '显示文件操作' })
    for (const name of ['显示搜索', '显示离线下载入口', '显示上传任务', '显示文件操作']) {
      const control = canvas.getByRole('checkbox', { name })
      await expect(control).toBeChecked()
      await userEvent.click(canvas.getByText(name, { exact: true }))
      await expect(control).toBeChecked()
      await userEvent.click(control)
      await expect(control).not.toBeChecked()
    }
    await expect(fileActions).not.toBeChecked()
    await userEvent.click(navigation.getByRole('button', { name: '快捷键' }))
    await waitFor(() => expect(canvas.getByRole('toolbar', { name: '快捷键配置操作' })).toBeVisible())
    await userEvent.click(canvas.getByRole('button', { name: '关闭偏好设置' }))
    await waitFor(() => expect(body.queryByRole('dialog')).not.toBeInTheDocument())
    await expect(trigger).toHaveFocus()
  }
  finally {
    await page.viewport(viewport.width, viewport.height)
  }
})

Default.test('keeps mobile navigation and returns through each preference level', async ({ canvasElement }) => {
  const { page } = await import('vitest/browser')
  const viewport = { width: window.innerWidth, height: window.innerHeight }
  const body = within(canvasElement.ownerDocument.body)
  try {
    await page.viewport(390, 844)
    await userEvent.click(within(canvasElement).getByRole('button', { name: '打开偏好设置' }))
    const dialog = await body.findByRole('dialog', { name: '外观' })
    const canvas = within(dialog)
    await userEvent.click(canvas.getByRole('button', { name: '返回偏好设置' }))
    await userEvent.click(await canvas.findByRole('button', { name: '缓存空间' }))
    await waitFor(() => expect(canvas.getByRole('region', { name: '缓存概览' })).toBeVisible())
    await expect(canvas.getByText('图片与封面')).toBeVisible()
    await waitFor(() => expect(canvas.queryByText('正在统计…')).not.toBeInTheDocument())
    await expect(dialog.scrollWidth).toBeLessThanOrEqual(dialog.clientWidth)
    await userEvent.click(canvas.getByRole('button', { name: '返回偏好设置' }))
    await userEvent.click(await canvas.findByRole('button', { name: '播放器' }))
    await userEvent.click(await canvas.findByRole('button', { name: '控制栏' }))
    const fileActions = await canvas.findByRole('checkbox', { name: '显示文件操作' })
    await expect(fileActions).toBeChecked()
    await userEvent.click(fileActions)
    await expect(fileActions).not.toBeChecked()
    await userEvent.click(canvas.getByRole('button', { name: '返回播放器' }))
    await userEvent.click(await canvas.findByRole('button', { name: '快捷键' }))
    await waitFor(() => expect(canvas.getByRole('heading', { name: '快捷键' })).toBeVisible())
    await userEvent.click(canvas.getByRole('button', { name: '返回播放器' }))
    await waitFor(() => expect(canvas.getByRole('navigation', { name: '播放器偏好分类' })).toBeVisible())
    await userEvent.click(canvas.getByRole('button', { name: '返回偏好设置' }))
    await waitFor(() => expect(canvas.getByRole('navigation', { name: '偏好设置分类' })).toBeVisible())
    await userEvent.click(canvas.getByRole('button', { name: '关闭偏好设置' }))
    await waitFor(() => expect(body.queryByRole('dialog')).not.toBeInTheDocument())
  }
  finally {
    await page.viewport(viewport.width, viewport.height)
  }
})

Default.test('keeps appearance, file loading, playback and about pages usable without horizontal overflow at 320px', async ({ canvasElement }) => {
  const { page } = await import('vitest/browser')
  const viewport = { width: window.innerWidth, height: window.innerHeight }
  const body = within(canvasElement.ownerDocument.body)
  try {
    await page.viewport(320, 740)
    const trigger = within(canvasElement).getByRole('button', { name: '打开偏好设置' })
    await userEvent.click(trigger)
    const dialog = await body.findByRole('dialog', { name: '外观' })
    const canvas = within(dialog)

    async function settledPage(name: string) {
      await waitFor(async () => {
        await expect(dialog).toHaveAccessibleName(name)
        await expect(canvas.getAllByRole('heading', { name })).toHaveLength(1)
        await expect(dialog.getAnimations({ subtree: true }).some(animation => animation.playState === 'running')).toBe(false)
      })
      await expect(dialog.scrollWidth).toBeLessThanOrEqual(dialog.clientWidth)
    }

    async function contained(control: HTMLElement) {
      await expect(control).toBeVisible()
      const bounds = control.getBoundingClientRect()
      const dialogBounds = dialog.getBoundingClientRect()
      await expect(bounds.left).toBeGreaterThanOrEqual(dialogBounds.left)
      await expect(bounds.right).toBeLessThanOrEqual(dialogBounds.right)
    }

    await settledPage('外观')
    const theme = canvas.getByRole('combobox', { name: '主题' })
    await contained(theme)
    await expect(theme).toHaveValue('system')
    await userEvent.selectOptions(theme, 'light')
    await expect(theme).toHaveValue('light')

    const motion = canvas.getByRole('combobox', { name: '动画' })
    await contained(motion)
    await expect(motion).toHaveValue('system')
    await userEvent.selectOptions(motion, 'reduce')
    await expect(motion).toHaveValue('reduce')
    await expect(document.documentElement).toHaveAttribute('data-ui-motion', 'reduce')
    await expect(JSON.parse(localStorage.getItem('115Master_user_settings') || '{}').motion).toBe('reduce')
    await userEvent.selectOptions(motion, 'standard')
    await expect(document.documentElement).toHaveAttribute('data-ui-motion', 'standard')

    await userEvent.click(canvas.getByRole('button', { name: '返回偏好设置' }))
    await settledPage('偏好设置')
    await userEvent.click(canvas.getByRole('button', { name: '文件列表' }))
    await settledPage('文件列表')
    const loadMode = canvas.getByRole('combobox', { name: '加载方式' })
    await contained(loadMode)
    await expect(loadMode).toHaveValue('pagination')
    await userEvent.selectOptions(loadMode, 'infinite')
    await expect(loadMode).toHaveValue('infinite')
    await expect(canvas.queryByRole('combobox', { name: '每页条数' })).not.toBeInTheDocument()

    await userEvent.click(canvas.getByRole('button', { name: '返回偏好设置' }))
    await settledPage('偏好设置')
    await userEvent.click(canvas.getByRole('button', { name: '播放器' }))
    await settledPage('播放器')
    await userEvent.click(within(canvas.getByRole('navigation', { name: '播放器偏好分类' })).getByRole('button', { name: '播放' }))
    await settledPage('播放')
    const autoPlay = canvas.getByRole('checkbox', { name: '自动播放' })
    const seek = canvas.getByRole('spinbutton', { name: '快进 / 后退' })
    const sampling = canvas.getByRole('combobox', { name: '最大采样间隔' })
    for (const control of [autoPlay, seek, sampling])
      await contained(control)
    await expect(autoPlay).toBeChecked()
    await userEvent.click(autoPlay)
    await expect(autoPlay).not.toBeChecked()
    await userEvent.clear(seek)
    await userEvent.type(seek, '8')
    await expect(seek).toHaveValue(8)
    await userEvent.selectOptions(sampling, '30')
    await expect(sampling).toHaveValue('30')
    await expect(dialog.scrollWidth).toBeLessThanOrEqual(dialog.clientWidth)

    await userEvent.click(canvas.getByRole('button', { name: '返回播放器' }))
    await settledPage('播放器')
    await userEvent.click(canvas.getByRole('button', { name: '返回偏好设置' }))
    await settledPage('偏好设置')
    await userEvent.click(canvas.getByRole('button', { name: '关于' }))
    await settledPage('关于')
    for (const name of ['GitHub 主页', '提交反馈', '赞助']) {
      const link = canvas.getByRole('link', { name })
      await contained(link)
      await expect(link).toHaveAttribute('href', expect.stringMatching(/^https:\/\//))
    }
    await expect(canvas.getByRole('link', { name: '提交反馈' })).toHaveAttribute('href', 'https://github.com/cbingb666/115master/issues/new/choose')
    await expect(canvas.getByRole('link', { name: '提交反馈' })).toHaveAttribute('target', '_blank')
    await userEvent.click(canvas.getByRole('button', { name: '关闭偏好设置' }))
    await waitFor(() => expect(body.queryByRole('dialog')).not.toBeInTheDocument())
    await expect(trigger).toHaveFocus()
  }
  finally {
    await page.viewport(viewport.width, viewport.height)
  }
})

Shortcuts.test('keeps recording and fixed progress slots usable at 320px', async ({ canvasElement }) => {
  const { page, userEvent: native } = await import('vitest/browser')
  const viewport = { width: window.innerWidth, height: window.innerHeight }
  const body = within(canvasElement.ownerDocument.body)
  try {
    await page.viewport(320, 740)
    await userEvent.click(within(canvasElement).getByRole('button', { name: '打开偏好设置' }))
    const dialog = await body.findByRole('dialog', { name: '快捷键' })
    await waitFor(async () => {
      await expect(dialog).toBeVisible()
      await expect(dialog.getAnimations({ subtree: true }).some(animation => animation.playState === 'running')).toBe(false)
    })
    const canvas = within(dialog)
    await waitFor(() => expect(canvas.getAllByRole('textbox', { name: '搜索快捷键' })).toHaveLength(1))
    const search = canvas.getByRole('textbox', { name: '搜索快捷键' })
    await userEvent.type(search, '跳转')
    const progress = canvas.getByRole('group', { name: '0-90% 跳转快捷键' })
    const slots = within(progress)
    const target = slots.getByRole('button', { name: '0-90% 跳转 20%：2' })
    const height = progress.getBoundingClientRect().height
    await userEvent.click(target)
    await expect(progress.getBoundingClientRect().height).toBeCloseTo(height, 2)
    await native.keyboard('j')
    await expect(slots.getByRole('button', { name: '0-90% 跳转 30%：3' })).toBeVisible()
    await userEvent.click(slots.getByRole('button', { name: '删除0-90% 跳转 20%：J' }))
    const empty = slots.getByRole('button', { name: '0-90% 跳转 20%：添加快捷键' })
    await expect(empty).toHaveFocus()
    await expect(slots.getByRole('button', { name: '0-90% 跳转 30%：3' })).toBeVisible()
    await native.keyboard('{Enter}k')
    await expect(slots.getByRole('button', { name: '0-90% 跳转 20%：K' })).toBeVisible()

    await userEvent.clear(search)
    await userEvent.type(search, '播放/暂停')
    const row = canvas.getByRole('group', { name: '播放/暂停快捷键' })
    const recorder = within(row).getByRole('button', { name: '播放/暂停：Space' })
    const rowHeight = row.getBoundingClientRect().height
    await userEvent.click(recorder)
    await expect(row.getBoundingClientRect().height).toBeCloseTo(rowHeight, 2)
    await native.keyboard('{Escape}')
    await expect(recorder).toHaveFocus()
    await expect(recorder).toHaveTextContent('Space')
    await expect(dialog).toBeVisible()
    await native.keyboard('{Enter}{Control>}{Alt>}{Shift>}{ArrowRight}{/Shift}{/Alt}{/Control}')
    await expect(recorder).toHaveTextContent('→')
    await expect(recorder).toHaveAttribute('aria-pressed', 'false')
    await expect(row.scrollWidth).toBeLessThanOrEqual(row.clientWidth)
    await expect(recorder.getBoundingClientRect().right).toBeLessThanOrEqual(row.getBoundingClientRect().right + 1)
    await expect(dialog.scrollWidth).toBeLessThanOrEqual(dialog.clientWidth)
    await userEvent.click(canvas.getByRole('button', { name: '关闭偏好设置' }))
    await waitFor(() => expect(body.queryByRole('dialog')).not.toBeInTheDocument())
  }
  finally {
    await page.viewport(viewport.width, viewport.height)
  }
})

Shortcuts.test('keeps shortcut search in the desktop title bar and available after navigation and resizing', async ({ canvasElement }) => {
  const { page } = await import('vitest/browser')
  const viewport = { width: window.innerWidth, height: window.innerHeight }
  const body = within(canvasElement.ownerDocument.body)
  try {
    await page.viewport(1024, 800)
    await userEvent.click(within(canvasElement).getByRole('button', { name: '打开偏好设置' }))
    const dialog = await body.findByRole('dialog', { name: '偏好设置' })
    const canvas = within(dialog)
    await waitFor(async () => {
      await expect(dialog).toBeVisible()
      await expect(canvas.getAllByRole('textbox', { name: '搜索快捷键' })).toHaveLength(1)
      await expect(dialog.getAnimations({ subtree: true }).some(animation => animation.playState === 'running')).toBe(false)
    })
    const search = canvas.getByRole('textbox', { name: '搜索快捷键' })
    const heading = canvas.getByRole('heading', { name: '偏好设置' })
    await expect(search).toHaveAttribute('placeholder', '搜索')
    await expect(heading.closest('header')).toContainElement(search)
    const searchBounds = search.getBoundingClientRect()
    const headingBounds = heading.getBoundingClientRect()
    await expect(Math.abs(searchBounds.y + searchBounds.height / 2 - headingBounds.y - headingBounds.height / 2)).toBeLessThanOrEqual(1)

    await userEvent.type(search, '静音')
    await expect(canvas.getByRole('group', { name: '静音快捷键' })).toBeVisible()
    await expect(canvas.queryByRole('group', { name: '播放/暂停快捷键' })).not.toBeInTheDocument()
    await userEvent.click(canvas.getByRole('button', { name: '清空搜索' }))
    await expect(search).toHaveValue('')
    await expect(canvas.getByRole('group', { name: '播放/暂停快捷键' })).toBeVisible()

    const navigation = within(canvas.getByRole('navigation', { name: '偏好设置分类' }))
    await userEvent.click(navigation.getByRole('button', { name: '播放' }))
    await waitFor(() => expect(canvas.queryByRole('textbox', { name: '搜索快捷键' })).not.toBeInTheDocument())
    await userEvent.click(navigation.getByRole('button', { name: '快捷键' }))
    await waitFor(() => expect(canvas.getAllByRole('textbox', { name: '搜索快捷键' })).toHaveLength(1))

    await page.viewport(320, 740)
    await waitFor(async () => {
      await expect(dialog).toHaveAccessibleName('快捷键')
      await expect(canvas.getAllByRole('textbox', { name: '搜索快捷键' })).toHaveLength(1)
      await expect(dialog.getAnimations({ subtree: true }).some(animation => animation.playState === 'running')).toBe(false)
    })
    const mobileSearch = canvas.getByRole('textbox', { name: '搜索快捷键' })
    await expect(mobileSearch).toBeVisible()
    await expect(mobileSearch).toHaveAttribute('placeholder', '搜索')
    await userEvent.type(mobileSearch, '静音')
    await expect(canvas.getByRole('group', { name: '静音快捷键' })).toBeVisible()
    await expect(canvas.queryByRole('group', { name: '播放/暂停快捷键' })).not.toBeInTheDocument()
    await userEvent.click(canvas.getByRole('button', { name: '清空搜索' }))
    await expect(mobileSearch).toHaveValue('')
    await expect(dialog.scrollWidth).toBeLessThanOrEqual(dialog.clientWidth)
    const mobileBounds = mobileSearch.getBoundingClientRect()
    const dialogBounds = dialog.getBoundingClientRect()
    await expect(mobileBounds.left).toBeGreaterThanOrEqual(dialogBounds.left)
    await expect(mobileBounds.right).toBeLessThanOrEqual(dialogBounds.right)
    await userEvent.click(canvas.getByRole('button', { name: '关闭偏好设置' }))
    await waitFor(() => expect(body.queryByRole('dialog')).not.toBeInTheDocument())
  }
  finally {
    await page.viewport(viewport.width, viewport.height)
  }
})

Search.test('saves the history limit and restores it after reopening preferences', async ({ canvasElement }) => {
  const body = within(canvasElement.ownerDocument.body)
  const trigger = within(canvasElement).getByRole('button', { name: '打开偏好设置' })
  await userEvent.click(trigger)
  const dialog = await body.findByRole('dialog')
  const canvas = within(dialog)
  const limit = canvas.getByRole('spinbutton', { name: '保留条数' })
  const helpText = '设为 0 不保留搜索历史。减少条数会删除较早的记录。'
  await expect(body.queryByText(helpText)).not.toBeInTheDocument()
  const help = canvas.getByRole('button', { name: '搜索历史帮助' })
  help.focus()
  await userEvent.keyboard('{Enter}')
  await waitFor(() => expect(body.getByText(helpText)).toBeVisible())
  await userEvent.keyboard('{Escape}')
  await waitFor(() => expect(body.queryByText(helpText)).not.toBeInTheDocument())
  await expect(help).toHaveFocus()
  await expect(limit).toHaveValue(10)
  await userEvent.clear(limit)
  await userEvent.type(limit, '25')
  await userEvent.tab()
  await expect(limit).toHaveValue(25)
  await userEvent.click(canvas.getByRole('button', { name: '关闭偏好设置' }))
  await waitFor(() => expect(body.queryByRole('dialog')).not.toBeInTheDocument())
  await userEvent.click(trigger)
  const reopened = within(await body.findByRole('dialog'))
  await expect(reopened.getByRole('spinbutton', { name: '保留条数' })).toHaveValue(25)
  await userEvent.clear(reopened.getByRole('spinbutton', { name: '保留条数' }))
  await userEvent.type(reopened.getByRole('spinbutton', { name: '保留条数' }), '0')
  await userEvent.tab()
  await expect(reopened.getByRole('spinbutton', { name: '保留条数' })).toHaveValue(0)
  await userEvent.click(reopened.getByRole('button', { name: '关闭偏好设置' }))
})
