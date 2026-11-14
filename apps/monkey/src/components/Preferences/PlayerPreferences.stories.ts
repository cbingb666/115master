import { Button, Dialog, NavigationStack } from '@115master/ui'
import { useMediaQuery } from '@vueuse/core'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { computed, onBeforeUnmount, ref } from 'vue'
import { PlayerCoreType } from '@/components/XPlayer/hooks/playerCore/types'
import { usePlayerPreferences } from '@/hooks/usePlayerPreferences'
import preview from '../../../.storybook/preview'
import PlayerPreferences from './PlayerPreferences'

const meta = preview.meta({
  title: 'App/PlayerPreferences',
  component: PlayerPreferences,
  args: { tab: 'play' },
  argTypes: {
    tab: { control: 'select', options: ['play', 'controls', 'shortcuts'] },
  },
  tags: ['autodocs', 'test'],
  parameters: {
    docs: {
      description: {
        component: '播放器的播放、控制栏与快捷键偏好，快捷键录入区分浏览、录制和冲突状态。',
      },
    },
  },
  render: args => ({
    components: { Button, Dialog, NavigationStack, PlayerPreferences },
    setup() {
      const preferences = usePlayerPreferences()
      const desktop = useMediaQuery('(min-width: 640px)')
      const open = ref(false)
      const title = computed(() => args.tab === 'shortcuts' ? '快捷键设置' : args.tab === 'controls' ? '控制栏设置' : '播放设置')
      let saved: typeof preferences.value | undefined

      function show() {
        if (saved) {
          open.value = true
          return
        }
        saved = preferences.value
        preferences.value = {
          ...saved,
          preferredCore: 'auto',
          progressBarLayout: 'separate',
          showFileActions: true,
          showSearch: true,
          showMagnetDownload: true,
          showUploadTasks: true,
          autoPlay: true,
          autoPlayNext: true,
          autoPlayNextCountdownSeconds: 5,
          longPressPlaybackRate: 3,
          seekSeconds: 5,
          highSpeedSeekSeconds: 30,
          percentageSeek: 10,
          autoLoadThumbnails: true,
          thumbnailQuality: 'auto',
          thumbnailsSamplingInterval: 60,
          shortcutsPreference: { actionKeyBindings: {} },
        }
        open.value = true
      }

      function restore() {
        if (!saved)
          return
        preferences.value = saved
        saved = undefined
      }

      onBeforeUnmount(restore)
      return { args, desktop, open, title, show }
    },
    template: `
      <div class="rounded-2xl bg-linear-to-br from-amber-900 via-zinc-500 to-sky-900 p-8">
        <Button @click="show">打开{{ title }}</Button>
        <Dialog v-model:open="open" class="app-preferences-dialog" label="播放器偏好" size="lg" :inset="false">
          <NavigationStack :immersive="!desktop" :title="title" :page-key="args.tab ?? 'play'" close-label="关闭偏好设置" @dismiss="open = false">
            <PlayerPreferences :tab="args.tab" />
          </NavigationStack>
        </Dialog>
      </div>
    `,
  }),
})

export const Default = meta.story({ name: '播放设置' })

export const Controls = meta.story({ name: '控制栏设置', args: { tab: 'controls' } })

Controls.test('切换进度条布局并在重新打开设置时保留', async ({ canvasElement }) => {
  const trigger = within(canvasElement).getByRole('button', { name: '打开控制栏设置' })
  const body = within(canvasElement.ownerDocument.body)
  await userEvent.click(trigger)
  let dialog = await body.findByRole('dialog', { name: '播放器偏好' })
  const select = within(dialog).getByRole('combobox', { name: '进度条布局' })
  await expect(select).toHaveValue('separate')
  await expect(within(select).getAllByRole('option').map(option => option.textContent)).toEqual(['独立', '紧凑'])
  await userEvent.selectOptions(select, 'compact')
  await userEvent.click(within(dialog).getByRole('button', { name: '关闭偏好设置' }))
  await waitFor(() => expect(body.queryByRole('dialog')).not.toBeInTheDocument())
  await userEvent.click(trigger)
  dialog = await body.findByRole('dialog', { name: '播放器偏好' })
  await expect(within(dialog).getByRole('combobox', { name: '进度条布局' })).toHaveValue('compact')
})

export const Shortcuts = Default.extend({
  name: '快捷键设置',
  args: { tab: 'shortcuts' },
})

Default.test('选择预览画质并保存，重新打开设置仍保留所选四档', async ({ canvasElement }) => {
  const trigger = within(canvasElement).getByRole('button', { name: '打开播放设置' })
  const body = within(canvasElement.ownerDocument.body)
  await userEvent.click(trigger)
  let dialog = await body.findByRole('dialog', { name: '播放器偏好' })
  let quality = within(dialog).getByRole('combobox', { name: '预览画质' })
  await expect(quality).toHaveValue('auto')
  await expect(within(quality).getAllByRole('option').map(option => option.textContent)).toEqual(['自动', '高（1080p）', '中（720p）', '低（360p）'])
  await expect(body.queryByText('自动根据窗口大小选择画质。')).not.toBeInTheDocument()
  await userEvent.click(within(dialog).getByRole('button', { name: '预览画质帮助' }))
  await waitFor(() => expect(body.getByText('自动根据窗口大小选择画质。')).toBeVisible())
  await userEvent.keyboard('{Escape}')
  await waitFor(() => expect(body.queryByText('自动根据窗口大小选择画质。')).not.toBeInTheDocument())
  for (const value of ['high', 'medium', 'low', 'auto']) {
    await userEvent.selectOptions(quality, value)
    await expect(quality).toHaveValue(value)
    await waitFor(() => expect(JSON.parse(localStorage.getItem('115Master_user_settings')!).player.thumbnailQuality).toBe(value))
    await userEvent.click(within(dialog).getByRole('button', { name: '关闭偏好设置' }))
    await waitFor(() => expect(body.queryByRole('dialog')).not.toBeInTheDocument())
    await userEvent.click(trigger)
    dialog = await body.findByRole('dialog', { name: '播放器偏好' })
    quality = within(dialog).getByRole('combobox', { name: '预览画质' })
    await expect(quality).toHaveValue(value)
  }
})

Default.test('键盘选择播放核心后保存，重新打开设置仍保留选择', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const body = within(canvasElement.ownerDocument.body)
  const trigger = canvas.getByRole('button', { name: '打开播放设置' })
  await userEvent.click(trigger)
  const dialog = await body.findByRole('dialog', { name: '播放器偏好' })
  const settings = within(dialog)
  const core = settings.getByRole('combobox', { name: '首选播放核心' })
  await expect(core).toHaveValue('auto')
  await expect(body.queryByText('优先使用所选核心，不适用或播放失败时自动切换。下次加载视频时生效。')).not.toBeInTheDocument()
  const help = settings.getByRole('button', { name: '播放核心帮助' })
  await userEvent.click(help)
  await waitFor(() => expect(body.getByText('优先使用所选核心，不适用或播放失败时自动切换。下次加载视频时生效。')).toBeVisible())
  await userEvent.keyboard('{Escape}')
  await waitFor(() => expect(body.queryByText('优先使用所选核心，不适用或播放失败时自动切换。下次加载视频时生效。')).not.toBeInTheDocument())
  await waitFor(() => expect(dialog.getAnimations({ subtree: true }).some(animation => animation.playState === 'running')).toBe(false))
  core.focus()
  await expect(core).toHaveFocus()
  const { userEvent: native } = await import('vitest/browser')
  await native.keyboard(' {ArrowDown}{Enter}')
  await expect(core).toHaveValue(PlayerCoreType.Mp4)
  await userEvent.click(help)
  await waitFor(() => expect(body.getByText('适用于 MP4 和部分 MOV 文件')).toBeVisible())
  await userEvent.keyboard('{Escape}')
  await userEvent.selectOptions(core, PlayerCoreType.AvPlayer)
  await userEvent.click(help)
  await waitFor(() => expect(body.getByText('目前适用于 MKV、AVI、RM、RMVB、WMV、ASF、ISO；ISO 支持未加密蓝光/DVD 的默认标题播放，不支持光盘菜单。')).toBeVisible())
  await userEvent.keyboard('{Escape}')
  await waitFor(() => expect(JSON.parse(localStorage.getItem('115Master_user_settings')!).player.preferredCore).toBe(PlayerCoreType.AvPlayer))
  await userEvent.click(settings.getByRole('button', { name: '关闭偏好设置' }))
  await waitFor(() => expect(body.queryByRole('dialog')).not.toBeInTheDocument())
  await userEvent.click(trigger)
  const reopened = await body.findByRole('dialog', { name: '播放器偏好' })
  await expect(within(reopened).getByRole('combobox', { name: '首选播放核心' })).toHaveValue(PlayerCoreType.AvPlayer)
})

Default.test('shows autoplay guidance only when help is activated', async ({ canvasElement }) => {
  const body = within(canvasElement.ownerDocument.body)
  await userEvent.click(within(canvasElement).getByRole('button', { name: '打开播放设置' }))
  const dialog = await body.findByRole('dialog', { name: '播放器偏好' })
  const settings = within(dialog)
  await expect(settings.queryByText('进入播放页后自动开始播放。')).not.toBeInTheDocument()
  await expect(settings.queryByRole('link', { name: '如何开启声音？' })).not.toBeInTheDocument()
  const help = settings.getByRole('button', { name: '自动播放帮助' })
  help.focus()
  await userEvent.keyboard('{Enter}')
  await waitFor(() => expect(body.getByText('进入播放页后自动开始播放。')).toBeVisible())
  const panel = body.getByRole('dialog', { name: '自动播放帮助' })
  await waitFor(() => {
    const anchor = help.getBoundingClientRect()
    const bounds = panel.getBoundingClientRect()
    expect(Math.abs(bounds.left - anchor.left)).toBeLessThan(2)
    expect(bounds.top).toBeGreaterThanOrEqual(anchor.bottom)
  })
  await expect(body.getByRole('link', { name: '如何开启声音？' })).toHaveAttribute('href', 'https://github.com/cbingb666/115master/discussions/206')
  await userEvent.keyboard('{Escape}')
  await waitFor(() => expect(body.queryByText('进入播放页后自动开始播放。')).not.toBeInTheDocument())
  await expect(help).toHaveFocus()
  await expect(settings.getByRole('checkbox', { name: '自动播放' })).toBeChecked()
})

Default.test('opens playback settings only after explicit activation', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const body = within(canvasElement.ownerDocument.body)
  await expect(body.queryByRole('dialog')).not.toBeInTheDocument()
  const trigger = canvas.getByRole('button', { name: '打开播放设置' })
  await userEvent.click(trigger)
  const dialog = await body.findByRole('dialog', { name: '播放器偏好' })
  await expect(within(dialog).getByRole('spinbutton', { name: '长按倍速' })).toHaveValue(3)
  await userEvent.click(within(dialog).getByRole('button', { name: '关闭偏好设置' }))
  await waitFor(() => expect(body.queryByRole('dialog')).not.toBeInTheDocument())
  await expect(trigger).toHaveFocus()
})

Default.test('自动播放下一集紧随自动播放，并保存开关和倒计时', async ({ canvasElement }) => {
  await userEvent.click(within(canvasElement).getByRole('button', { name: '打开播放设置' }))
  const dialog = await within(canvasElement.ownerDocument.body).findByRole('dialog', { name: '播放器偏好' })
  const settings = within(dialog)
  const autoPlay = settings.getByRole('checkbox', { name: '自动播放' })
  const autoPlayNext = settings.getByRole('checkbox', { name: '自动播放下一集' })
  const countdown = settings.getByRole('spinbutton', { name: '自动播放下一集倒计时' })
  await expect(settings.getAllByRole('checkbox').slice(0, 2)).toEqual([autoPlay, autoPlayNext])
  await expect(autoPlayNext).toBeChecked()
  for (const name of ['自动播放', '自动播放下一集', '全片后台预加载']) {
    const control = settings.getByRole('checkbox', { name })
    const checked = (control as HTMLInputElement).checked
    await userEvent.click(settings.getByText(name, { exact: true }))
    await expect(control).toHaveProperty('checked', checked)
  }
  await expect(countdown).toHaveValue(5)
  autoPlayNext.focus()
  await userEvent.tab()
  await expect(countdown).toHaveFocus()
  await userEvent.clear(countdown)
  await userEvent.type(countdown, '12')
  await userEvent.tab()
  await expect(countdown).toHaveValue(12)
  await userEvent.clear(countdown)
  await userEvent.type(countdown, '61')
  await userEvent.tab()
  await expect(countdown).toHaveValue(12)
  await expect(settings.getByText('请输入 1–60 的整数秒')).toBeVisible()
  await userEvent.click(autoPlayNext)
  await expect(autoPlayNext).not.toBeChecked()
  await expect(autoPlay).toBeChecked()
  await expect(countdown).toBeDisabled()
  await waitFor(() => expect(JSON.parse(localStorage.getItem('115Master_user_settings')!).player).toMatchObject({
    autoPlayNext: false,
    autoPlayNextCountdownSeconds: 12,
  }))
  await userEvent.click(autoPlayNext)
  await expect(countdown).toBeEnabled()
  await expect(countdown).toHaveValue(12)
})

Shortcuts.test('opens shortcut settings only after explicit activation', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const body = within(canvasElement.ownerDocument.body)
  await expect(body.queryByRole('dialog')).not.toBeInTheDocument()
  const trigger = canvas.getByRole('button', { name: '打开快捷键设置' })
  await userEvent.click(trigger)
  const dialog = await body.findByRole('dialog', { name: '播放器偏好' })
  await waitFor(() => expect(within(dialog).getByRole('toolbar', { name: '快捷键配置操作' })).toBeVisible())
  await userEvent.click(within(dialog).getByRole('button', { name: '关闭偏好设置' }))
  await waitFor(() => expect(body.queryByRole('dialog')).not.toBeInTheDocument())
  await expect(trigger).toHaveFocus()
})

Shortcuts.test('moves keyboard focus to the add control after deleting the last binding', async ({ canvasElement }) => {
  const { userEvent: native } = await import('vitest/browser')
  await userEvent.click(within(canvasElement).getByRole('button', { name: '打开快捷键设置' }))
  const dialog = await within(canvasElement.ownerDocument.body).findByRole('dialog', { name: '播放器偏好' })
  await waitFor(() => expect(dialog).toBeVisible())
  const canvas = within(dialog)
  const play = canvas.getByRole('button', { name: '播放/暂停：Space' })
  play.focus()
  const remove = canvas.getByRole('button', { name: '删除播放/暂停：Space' })
  remove.focus()
  await expect(remove).toHaveFocus()
  await native.keyboard('{Enter}')
  const add = canvas.getByRole('button', { name: '播放/暂停：添加快捷键' })
  await expect(add).toHaveFocus()
  await expect(add).toHaveAttribute('aria-pressed', 'false')
  await native.keyboard('{Enter}q')
  await expect(canvas.getByRole('button', { name: '播放/暂停：Q' })).toBeVisible()
})

Shortcuts.test('shows directly editable keys and cancels the previous recorder when switching actions', async ({ canvasElement }) => {
  const { userEvent: native } = await import('vitest/browser')
  await userEvent.click(within(canvasElement).getByRole('button', { name: '打开快捷键设置' }))
  const dialog = await within(canvasElement.ownerDocument.body).findByRole('dialog', { name: '播放器偏好' })
  await waitFor(() => expect(dialog).toBeVisible())
  const canvas = within(dialog)
  const play = canvas.getByRole('button', { name: '播放/暂停：Space' })
  const forward = canvas.getByRole('button', { name: '快进：→' })
  await expect(play).toBeVisible()
  await expect(forward).toBeVisible()
  await expect(canvas.getByRole('button', { name: '删除播放/暂停：Space' })).toBeInTheDocument()
  await userEvent.click(play)
  await native.keyboard('{Control>}{/Control}')
  await userEvent.click(forward)
  await expect(play).toHaveAttribute('aria-pressed', 'false')
  await expect(play).toHaveTextContent('Space')
  await expect(forward).toHaveAttribute('aria-pressed', 'true')
  await expect(canvas.queryByRole('button', { name: /^删除快进：/ })).not.toBeInTheDocument()
  await expect(canvas.getByRole('button', { name: '取消快进录入' })).toBeVisible()
  await native.keyboard('{Escape}')
  await expect(forward).toHaveAttribute('aria-pressed', 'false')
  await expect(forward).toHaveTextContent('→')
  await expect(forward).toHaveFocus()
})

Shortcuts.test('uses the action column as a single recording area and restores alternatives on cancellation', async ({ canvasElement }) => {
  await userEvent.click(within(canvasElement).getByRole('button', { name: '打开快捷键设置' }))
  const dialog = await within(canvasElement.ownerDocument.body).findByRole('dialog', { name: '播放器偏好' })
  await waitFor(() => expect(dialog).toBeVisible())
  const row = within(dialog).getByRole('group', { name: '快进快捷键' })
  const canvas = within(row)
  const forward = canvas.getByRole('button', { name: '快进：→' })
  const alternative = canvas.getByRole('button', { name: '快进：D' })
  await waitFor(() => expect(dialog.getAnimations({ subtree: true }).some(animation => animation.playState === 'running')).toBe(false))
  const bounds = row.getBoundingClientRect()
  await userEvent.click(forward)
  await expect(alternative).not.toBeVisible()
  await expect(canvas.queryByRole('button', { name: '快进：添加快捷键' })).not.toBeInTheDocument()
  await expect(canvas.queryByRole('button', { name: /^删除快进：/ })).not.toBeInTheDocument()
  await expect(row.getBoundingClientRect().height).toBe(bounds.height)
  await expect(row.getBoundingClientRect().width).toBe(bounds.width)
  await userEvent.click(canvas.getByRole('button', { name: '取消快进录入' }))
  await expect(alternative).toBeVisible()
  await expect(forward).toHaveTextContent('→')
  await expect(forward).toHaveFocus()
  await expect(canvas.getByRole('button', { name: '快进：添加快捷键' })).toBeVisible()
})

Shortcuts.test('returns focus to the first key after restoring defaults', async ({ canvasElement }) => {
  const { userEvent: native } = await import('vitest/browser')
  await userEvent.click(within(canvasElement).getByRole('button', { name: '打开快捷键设置' }))
  const dialog = await within(canvasElement.ownerDocument.body).findByRole('dialog', { name: '播放器偏好' })
  await waitFor(() => expect(dialog).toBeVisible())
  const canvas = within(dialog)
  await userEvent.click(canvas.getByRole('button', { name: '播放/暂停：Space' }))
  await native.keyboard('q')
  await expect(canvas.getByRole('button', { name: '播放/暂停：Q' })).toBeVisible()
  await userEvent.click(canvas.getByRole('button', { name: '重置播放/暂停快捷键' }))
  await waitFor(() => expect(canvas.getByRole('button', { name: '播放/暂停：Space' })).toBeVisible())
  await expect(canvas.getByRole('button', { name: '播放/暂停：Space' })).toHaveFocus()
})

Shortcuts.test('shortcut search matches action names, groups, raw bindings and displayed keys', async ({ canvasElement }) => {
  await userEvent.click(within(canvasElement).getByRole('button', { name: '打开快捷键设置' }))
  const dialog = await within(canvasElement.ownerDocument.body).findByRole('dialog', { name: '播放器偏好' })
  const canvas = within(dialog)
  const search = canvas.getByRole('textbox', { name: '搜索快捷键' })

  await userEvent.type(search, '声音')
  await waitFor(() => expect(canvas.getByRole('heading', { name: '声音' })).toBeVisible())
  await expect(canvas.getAllByRole('group')).toHaveLength(3)
  await expect(canvas.queryByRole('group', { name: '播放/暂停快捷键' })).not.toBeInTheDocument()
  await expect(canvas.getByRole('group', { name: '音量 +快捷键' })).toBeVisible()
  await expect(canvas.getByRole('group', { name: '音量 -快捷键' })).toBeVisible()
  await expect(canvas.getByRole('group', { name: '静音快捷键' })).toBeVisible()

  await userEvent.clear(search)
  await userEvent.type(search, '声音   静音')
  await expect(canvas.getAllByRole('group')).toHaveLength(1)
  await expect(canvas.getByRole('group', { name: '静音快捷键' })).toBeVisible()

  for (const query of ['  arROWright  ', '→', '播放    →']) {
    await userEvent.clear(search)
    await userEvent.type(search, query)
    await expect(canvas.getAllByRole('group')).toHaveLength(1)
    await expect(canvas.getByRole('group', { name: '快进快捷键' })).toBeVisible()
  }
})

Shortcuts.test('shortcut search shows an empty result and clears back to unchanged bindings', async ({ canvasElement }) => {
  await userEvent.click(within(canvasElement).getByRole('button', { name: '打开快捷键设置' }))
  const dialog = await within(canvasElement.ownerDocument.body).findByRole('dialog', { name: '播放器偏好' })
  const canvas = within(dialog)
  const search = canvas.getByRole('textbox', { name: '搜索快捷键' })
  const actionCount = canvas.getAllByRole('group').length
  await userEvent.type(search, '不存在的操作')
  await expect(canvas.getByText('未找到匹配的快捷键')).toBeVisible()
  await expect(canvas.queryByRole('group')).not.toBeInTheDocument()
  await expect(canvas.getByRole('button', { name: '清空搜索并显示全部' })).toBeVisible()
  await userEvent.click(canvas.getByRole('button', { name: '清空搜索并显示全部' }))
  await expect(search).toHaveValue('')
  await expect(search).toHaveFocus()
  await expect(canvas.getAllByRole('group')).toHaveLength(actionCount)
  await expect(canvas.getByRole('button', { name: '播放/暂停：Space' })).toBeVisible()

  await userEvent.type(search, '静音')
  await userEvent.click(canvas.getByRole('button', { name: '清空搜索' }))
  await expect(search).toHaveValue('')
  await expect(search).toHaveFocus()
  await expect(canvas.getAllByRole('group')).toHaveLength(actionCount)
})

Shortcuts.test('shortcut search ends recording without changing the hidden action', async ({ canvasElement }) => {
  const { userEvent: native } = await import('vitest/browser')
  await userEvent.click(within(canvasElement).getByRole('button', { name: '打开快捷键设置' }))
  const dialog = await within(canvasElement.ownerDocument.body).findByRole('dialog', { name: '播放器偏好' })
  const canvas = within(dialog)
  const search = canvas.getByRole('textbox', { name: '搜索快捷键' })
  await userEvent.click(canvas.getByRole('button', { name: '播放/暂停：Space' }))
  await userEvent.click(search)
  await userEvent.type(search, '静音')
  await expect(canvas.queryByRole('group', { name: '播放/暂停快捷键' })).not.toBeInTheDocument()
  await userEvent.click(canvas.getByRole('button', { name: '清空搜索' }))
  const play = canvas.getByRole('button', { name: '播放/暂停：Space' })
  await expect(play).toHaveAttribute('aria-pressed', 'false')
  await userEvent.click(play)
  await native.keyboard('z')
  await expect(canvas.getByRole('button', { name: '播放/暂停：Z' })).toBeVisible()
})

Shortcuts.test('confirms resetting all customized shortcuts in the application dialog', async ({ canvasElement }) => {
  const { userEvent: native } = await import('vitest/browser')
  await userEvent.click(within(canvasElement).getByRole('button', { name: '打开快捷键设置' }))
  const body = within(canvasElement.ownerDocument.body)
  const dialog = await body.findByRole('dialog', { name: '播放器偏好' })
  const canvas = within(dialog)
  await userEvent.click(canvas.getByRole('button', { name: '播放/暂停：Space' }))
  await native.keyboard('q')
  await expect(canvas.getByRole('button', { name: '播放/暂停：Q' })).toBeVisible()
  await userEvent.click(canvas.getByRole('button', { name: '重置全部' }))
  let confirmation = await body.findByRole('dialog', { name: '重置全部快捷键' })
  await userEvent.click(within(confirmation).getByRole('button', { name: '取消' }))
  await waitFor(() => expect(body.queryByRole('dialog', { name: '重置全部快捷键' })).not.toBeInTheDocument())
  await waitFor(() => expect(canvas.getByRole('button', { name: '播放/暂停：Q' })).toBeVisible())

  await userEvent.click(canvas.getByRole('button', { name: '重置全部' }))
  confirmation = await body.findByRole('dialog', { name: '重置全部快捷键' })
  await userEvent.click(within(confirmation).getByRole('button', { name: '恢复默认' }))
  await waitFor(() => expect(body.queryByRole('dialog', { name: '重置全部快捷键' })).not.toBeInTheDocument())
  await waitFor(() => expect(canvas.getByRole('button', { name: '播放/暂停：Space' })).toBeVisible())
  await expect(canvas.queryByRole('button', { name: '重置全部' })).not.toBeInTheDocument()
})

Shortcuts.test('shortcut search restores focus and selects the query when a changed binding leaves the results', async ({ canvasElement }) => {
  const { userEvent: native } = await import('vitest/browser')
  await userEvent.click(within(canvasElement).getByRole('button', { name: '打开快捷键设置' }))
  const dialog = await within(canvasElement.ownerDocument.body).findByRole('dialog', { name: '播放器偏好' })
  const canvas = within(dialog)
  const search = canvas.getByRole('textbox', { name: '搜索快捷键' }) as HTMLInputElement
  await userEvent.type(search, 'Space')
  await userEvent.click(canvas.getByRole('button', { name: '播放/暂停：Space' }))
  await native.keyboard('j')

  await expect(canvas.queryByRole('group', { name: '播放/暂停快捷键' })).not.toBeInTheDocument()
  await expect(search).toHaveValue('Space')
  await expect(search).toHaveFocus()
  await expect(search.selectionStart).toBe(0)
  await expect(search.selectionEnd).toBe('Space'.length)
  await expect(canvas.getByRole('status')).toHaveTextContent('已更新「播放/暂停」')
  await expect(canvas.queryByRole('group')).not.toBeInTheDocument()
  await expect(canvas.getByText('未找到匹配的快捷键')).toBeVisible()

  await userEvent.clear(search)
  await expect(canvas.getByRole('button', { name: '播放/暂停：J' })).toBeVisible()
  await expect(canvas.queryByText('已更新「播放/暂停」')).not.toBeInTheDocument()
})

Shortcuts.test('shortcut search matches compact displayed combinations while retaining multiple search terms', async ({ canvasElement }) => {
  const { userEvent: native } = await import('vitest/browser')
  await userEvent.click(within(canvasElement).getByRole('button', { name: '打开快捷键设置' }))
  const dialog = await within(canvasElement.ownerDocument.body).findByRole('dialog', { name: '播放器偏好' })
  const canvas = within(dialog)
  const search = canvas.getByRole('textbox', { name: '搜索快捷键' })
  await userEvent.click(canvas.getByRole('button', { name: '播放/暂停：Space' }))
  await native.keyboard('{Control>}k{/Control}')
  await expect(canvas.getByRole('button', { name: '播放/暂停：Ctrl + K' })).toBeVisible()

  for (const query of ['Ctrl+K', 'Ctrl + K', '播放   ctrl+k']) {
    await userEvent.clear(search)
    await userEvent.type(search, query)
    await expect(canvas.getAllByRole('group')).toHaveLength(1)
    await expect(canvas.getByRole('group', { name: '播放/暂停快捷键' })).toBeVisible()
  }
})

Shortcuts.test('keeps shortcut search at the top of the desktop dialog while the action list scrolls', async ({ canvasElement }) => {
  const { page } = await import('vitest/browser')
  const viewport = { width: window.innerWidth, height: window.innerHeight }
  try {
    await page.viewport(1024, 800)
    await userEvent.click(within(canvasElement).getByRole('button', { name: '打开快捷键设置' }))
    const dialog = await within(canvasElement.ownerDocument.body).findByRole('dialog', { name: '播放器偏好' })
    const canvas = within(dialog)
    await waitFor(() => expect(dialog.getAnimations({ subtree: true }).some(animation => animation.playState === 'running')).toBe(false))
    const search = canvas.getByRole('textbox', { name: '搜索快捷键' })
    const searchTop = search.getBoundingClientRect().top
    const headingBottom = canvas.getByRole('heading', { name: '快捷键设置' }).getBoundingClientRect().bottom
    const last = canvas.getByRole('button', { name: '播放信息：⇧ + S' })
    last.focus()
    await expect(last).toHaveFocus()

    await waitFor(() => {
      const dialogBounds = dialog.getBoundingClientRect()
      const lastBounds = last.getBoundingClientRect()
      const searchBounds = search.getBoundingClientRect()
      expect(lastBounds.top).toBeGreaterThanOrEqual(dialogBounds.top)
      expect(lastBounds.bottom).toBeLessThanOrEqual(dialogBounds.bottom)
      expect(searchBounds.top).toBeGreaterThanOrEqual(Math.max(0, headingBottom))
      expect(searchBounds.bottom).toBeLessThanOrEqual(Math.min(window.innerHeight, dialogBounds.bottom))
      expect(Math.abs(searchBounds.top - searchTop)).toBeLessThan(1)
    })

    await userEvent.type(search, '静音')
    await expect(canvas.getAllByRole('group')).toHaveLength(1)
    await expect(canvas.getByRole('group', { name: '静音快捷键' })).toBeVisible()
  }
  finally {
    await page.viewport(viewport.width, viewport.height)
  }
})

Shortcuts.test('keeps shortcut search free of persistent result counts and recording instructions', async ({ canvasElement }) => {
  await userEvent.click(within(canvasElement).getByRole('button', { name: '打开快捷键设置' }))
  const dialog = await within(canvasElement.ownerDocument.body).findByRole('dialog', { name: '播放器偏好' })
  const canvas = within(dialog)
  const search = canvas.getByRole('textbox', { name: '搜索快捷键' })
  await expect(canvas.queryByText(/\d+\s*项操作/)).not.toBeInTheDocument()
  await expect(canvas.queryByText('点击按键修改 · 松开保存 · Esc 取消')).not.toBeInTheDocument()

  await userEvent.type(search, '静音')
  await waitFor(() => expect(canvas.getByRole('group', { name: '静音快捷键' })).toBeVisible())
  await expect(canvas.queryByText(/\d+\s*项操作/)).not.toBeInTheDocument()
  await expect(canvas.queryByText('点击按键修改 · 松开保存 · Esc 取消')).not.toBeInTheDocument()
})
