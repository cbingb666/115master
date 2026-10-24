import { Button, Dialog, NavigationStack } from '@115master/ui'
import { useMediaQuery } from '@vueuse/core'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { computed, nextTick, onBeforeUnmount, ref } from 'vue'
import { usePlayerPreferences } from '@/hooks/usePlayerPreferences'
import preview from '../../../.storybook/preview'
import PlayerPreferences from './PlayerPreferences'

const meta = preview.meta({
  title: 'App/PlayerPreferences',
  component: PlayerPreferences,
  args: { tab: 'play' },
  argTypes: {
    tab: { control: 'select', options: ['play', 'shortcuts'] },
  },
  tags: ['autodocs', 'test'],
  parameters: {
    docs: {
      description: {
        component: '播放器的播放偏好与快捷键配置，录入控件区分浏览、录制和冲突状态。',
      },
    },
  },
  render: args => ({
    components: { Button, Dialog, NavigationStack, PlayerPreferences },
    setup() {
      const preferences = usePlayerPreferences()
      const desktop = useMediaQuery('(min-width: 640px)')
      const open = ref(false)
      const title = computed(() => args.tab === 'shortcuts' ? '快捷键设置' : '播放设置')
      const key = 'x-player-preferences'
      let saved: { preferences: typeof preferences.value, storage: string | null } | undefined

      function show() {
        saved = {
          preferences: preferences.value,
          storage: localStorage.getItem(key),
        }
        preferences.value = {
          ...saved.preferences,
          autoPlay: true,
          longPressPlaybackRate: 3,
          seekSeconds: 5,
          highSpeedSeekSeconds: 30,
          percentageSeek: 10,
          autoLoadThumbnails: true,
          thumbnailsSamplingInterval: 60,
          shortcutsPreference: { actionKeyBindings: {} },
        }
        open.value = true
      }

      function restore() {
        if (!saved)
          return
        const original = saved
        saved = undefined
        preferences.value = original.preferences
        void nextTick(() => {
          if (preferences.value !== original.preferences)
            return
          if (original.storage === null) {
            localStorage.removeItem(key)
            return
          }
          localStorage.setItem(key, original.storage)
        })
      }

      onBeforeUnmount(restore)
      return { args, desktop, open, title, show, restore }
    },
    template: `
      <div class="rounded-2xl bg-linear-to-br from-amber-900 via-zinc-500 to-sky-900 p-8">
        <Button @click="show">打开{{ title }}</Button>
        <Dialog v-model:open="open" class="app-preferences-dialog" label="播放器偏好" size="lg" :inset="false" @closed="restore">
          <NavigationStack :immersive="!desktop" :title="title" :page-key="args.tab ?? 'play'" close-label="关闭偏好设置" @dismiss="open = false">
            <PlayerPreferences :tab="args.tab" />
          </NavigationStack>
        </Dialog>
      </div>
    `,
  }),
})

export const Default = meta.story({ name: '播放设置' })

export const Shortcuts = Default.extend({
  name: '快捷键设置',
  args: { tab: 'shortcuts' },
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
