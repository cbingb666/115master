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
