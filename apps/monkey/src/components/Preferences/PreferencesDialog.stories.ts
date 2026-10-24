import type { PreferenceSection } from './sections'
import { Button } from '@115master/ui'
import { createPinia, disposePinia } from 'pinia'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { getCurrentInstance, nextTick, onBeforeUnmount } from 'vue'
import { usePlayerPreferences } from '@/hooks/usePlayerPreferences'
import { drive115 } from '@/utils/drive115Instance'
import preview from '../../../.storybook/preview'
import { closePreferencesDialog, resetPreferencesDialog, usePreferencesDialog } from './dialog'
import { PreferencesDialog } from './PreferencesDialog'

const meta = preview.type<{ args: { section: PreferenceSection } }>().meta({
  title: 'App/PreferencesDialog',
  component: PreferencesDialog,
  tags: ['autodocs', 'test'],
  args: { section: ['appearance'] },
  parameters: {
    controls: { disable: true },
    docs: {
      description: {
        component: '应用偏好设置。桌面使用独立头部与分栏滚动，移动端保留逐级导航；关闭后焦点回到入口。',
      },
    },
  },
  render: args => ({
    components: { Button, PreferencesDialog },
    setup() {
      const pinia = createPinia()
      getCurrentInstance()?.appContext.app.use(pinia)
      const getUserAq = drive115.user.getUserAq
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
                is_global_vip: false,
                is_forever: false,
                vip: true,
                desc: 'VIP 用户',
                expire: '',
                expire_str: '2031-11-16',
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
      const savedStorage = localStorage.getItem('x-player-preferences')
      preferences.value = {
        ...savedPreferences,
        autoPlay: true,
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
        disposePinia(pinia)
        preferences.value = savedPreferences
        void nextTick(() => {
          if (preferences.value !== savedPreferences)
            return
          if (savedStorage === null)
            localStorage.removeItem('x-player-preferences')
          else
            localStorage.setItem('x-player-preferences', savedStorage)
        })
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

export const Shortcuts = Default.extend({
  name: '快捷键设置',
  args: { section: ['player', 'shortcuts'] },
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
    await userEvent.click(navigation.getByRole('button', { name: '文件列表' }))
    await waitFor(() => expect(canvas.getByRole('combobox', { name: '加载方式' })).toBeVisible())
    await userEvent.click(navigation.getByRole('button', { name: '播放器' }))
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
    await userEvent.click(await canvas.findByRole('button', { name: '播放器' }))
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
