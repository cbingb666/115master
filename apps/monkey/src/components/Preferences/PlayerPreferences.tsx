import type { PropType } from 'vue'
import type { PlayerPreferenceSection } from './sections'
import { Input } from '@115master/ui'
import { defineComponent } from 'vue'
import { usePlayerPreferences } from '@/hooks/usePlayerPreferences'
import { usePreferencesDialog } from './dialog'
import PlayerShortcutsPreferences from './PlayerShortcutsPreferences.vue'

export function usePlayerPreferencesDialog() {
  const open = usePreferencesDialog()
  return (tab: PlayerPreferenceSection = 'play') => {
    open(['player', tab])
  }
}

type NumberPreference = (
  | 'longPressPlaybackRate'
  | 'seekSeconds'
  | 'highSpeedSeekSeconds'
  | 'percentageSeek'
)

const NUMBERS: Array<{
  key: NumberPreference
  label: string
  min: number
  max: number
  step: number
  suffix?: string
}> = [
  { key: 'longPressPlaybackRate', label: '长按倍速', min: 0.1, max: 15, step: 0.1 },
  { key: 'seekSeconds', label: '快进 / 后退', min: 1, max: 300, step: 1, suffix: 'S' },
  { key: 'highSpeedSeekSeconds', label: '高速快进 / 后退', min: 1, max: 300, step: 1, suffix: 'S' },
  { key: 'percentageSeek', label: '百分比快进 / 后退', min: 0.1, max: 100, step: 0.1, suffix: '%' },
]

const PlayerPreferences = defineComponent({
  name: 'PlayerPreferences',

  props: {
    tab: {
      type: String as PropType<PlayerPreferenceSection>,
      default: 'play',
    },
  },

  setup(props) {
    const preferences = usePlayerPreferences()

    return () => (
      <div class="app-player-preferences app-field-soft flex min-h-0 flex-col sm:h-full">
        {props.tab === 'play' && (
          <div class="flex flex-col gap-6 sm:mr-2 sm:min-h-0 sm:flex-1 sm:overflow-y-auto sm:pt-19 sm:pr-3 sm:pb-7 sm:pl-7 sm:[scrollbar-gutter:stable]">
            <section>
              <h3 class="text-base-content text-sm font-medium">控制</h3>
              <div class="divide-base-content/10 mt-3 divide-y rounded-xl bg-(--ui-field-surface) px-3 sm:rounded-lg">
                <div class="flex items-center justify-between gap-4 py-3">
                  <span class="min-w-0">
                    <span class="text-base-content block text-sm font-medium">自动播放</span>
                    <span class="text-base-content/55 mt-0.5 block text-xs">进入播放页后自动开始播放。</span>
                    <a
                      class="link link-hover text-base-content/55 mt-1 block text-xs"
                      href="https://github.com/cbingb666/115master/discussions/206"
                      target="_blank"
                    >
                      如何开启声音？
                    </a>
                  </span>
                  <input
                    type="checkbox"
                    aria-label="自动播放"
                    class="toggle toggle-sm toggle-primary"
                    checked={preferences.value.autoPlay}
                    onChange={event => preferences.value.autoPlay = (event.target as HTMLInputElement).checked}
                  />
                </div>

                {NUMBERS.map(setting => (
                  <label key={setting.key} class="flex items-center justify-between gap-4 py-3">
                    <span class="text-base-content min-w-0 flex-1 text-sm font-medium">{setting.label}</span>
                    <Input
                      size="sm"
                      class="w-30 shrink-0 text-right tabular-nums"
                      type="number"
                      aria-label={setting.label}
                      min={setting.min}
                      max={setting.max}
                      step={setting.step}
                      value={preferences.value[setting.key]}
                      onInput={event => preferences.value[setting.key] = Number((event.target as HTMLInputElement).value)}
                    >
                      {{ suffix: () => <span class="w-3 shrink-0 text-left">{setting.suffix}</span> }}
                    </Input>
                  </label>
                ))}
              </div>
            </section>

            <section>
              <h3 class="text-base-content text-sm font-medium">预览图</h3>
              <div class="divide-base-content/10 mt-3 divide-y rounded-xl bg-(--ui-field-surface) px-3 sm:rounded-lg">
                <label class="flex items-center justify-between gap-4 py-3">
                  <span class="text-base-content text-sm font-medium">自动缓冲预览图</span>
                  <input
                    type="checkbox"
                    aria-label="自动缓冲预览图"
                    class="toggle toggle-sm toggle-primary"
                    checked={preferences.value.autoLoadThumbnails}
                    onChange={event => preferences.value.autoLoadThumbnails = (event.target as HTMLInputElement).checked}
                  />
                </label>

                <label class="flex items-center justify-between gap-4 py-3">
                  <span class="text-base-content min-w-0 flex-1 text-sm font-medium">最大采样间隔</span>
                  <select
                    aria-label="最大采样间隔"
                    class="select select-sm w-30 shrink-0 appearance-none text-right tabular-nums"
                    value={preferences.value.thumbnailsSamplingInterval}
                    onChange={event => preferences.value.thumbnailsSamplingInterval = Number((event.target as HTMLSelectElement).value)}
                  >
                    {[30, 60, 120].map(interval => (
                      <option key={interval} value={interval}>
                        {interval}
                        {' '}
                        S
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            </section>
          </div>
        )}

        {props.tab === 'shortcuts' && <PlayerShortcutsPreferences />}
      </div>
    )
  },
})

export default PlayerPreferences
