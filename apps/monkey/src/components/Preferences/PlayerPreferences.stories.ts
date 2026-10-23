import { Button, Dialog, NavigationStack } from '@115master/ui'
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
        component: '播放器偏好的播放字段与快捷键录制框共用无静态描边的浅底表面，保留聚焦、录制与冲突反馈。',
      },
    },
  },
  render: args => ({
    components: { Button, Dialog, NavigationStack, PlayerPreferences },
    setup() {
      const preferences = usePlayerPreferences()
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
      return { args, open, title, show, restore }
    },
    template: `
      <div class="rounded-2xl bg-linear-to-br from-amber-900 via-zinc-500 to-sky-900 p-8">
        <Button @click="show">打开{{ title }}</Button>
        <Dialog v-model:open="open" class="app-preferences-dialog" label="播放器偏好" size="lg" :inset="false" @closed="restore">
          <NavigationStack immersive :title="title" :page-key="args.tab ?? 'play'" close-label="关闭偏好设置" @dismiss="open = false">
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
