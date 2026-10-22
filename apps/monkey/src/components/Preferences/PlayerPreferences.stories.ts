import { nextTick, onBeforeUnmount, watch } from 'vue'
import { usePlayerPreferences } from '@/hooks/usePlayerPreferences'
import preview from '../../../.storybook/preview'
import { closePreferencesDialog, selectPreferenceSection, usePreferencesDialog, usePreferencesDialogState } from './dialog'
import PlayerPreferences from './PlayerPreferences'
import { PreferencesDialog } from './PreferencesDialog'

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
    components: { PreferencesDialog },
    setup() {
      const preferences = usePlayerPreferences()
      const dialog = usePreferencesDialogState()
      const open = usePreferencesDialog()
      const key = 'x-player-preferences'
      const saved = {
        preferences: preferences.value,
        storage: localStorage.getItem(key),
        visible: dialog.visible.value,
        section: dialog.section.value,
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
      watch(() => args.tab, tab => open(['player', tab ?? 'play']), { immediate: true })
      onBeforeUnmount(() => {
        if (saved.visible)
          open(saved.section)
        else
          closePreferencesDialog()
        selectPreferenceSection(saved.section)
        preferences.value = saved.preferences
        void nextTick(() => {
          if (preferences.value !== saved.preferences)
            return
          if (saved.storage === null) {
            localStorage.removeItem(key)
            return
          }
          localStorage.setItem(key, saved.storage)
        })
      })
    },
    template: `
      <div class="fixed inset-0 bg-linear-to-br from-amber-900 via-zinc-500 to-sky-900">
        <PreferencesDialog />
      </div>
    `,
  }),
})

export const Default = meta.story({ name: '播放设置' })

export const Shortcuts = Default.extend({
  name: '快捷键设置',
  args: { tab: 'shortcuts' },
})
