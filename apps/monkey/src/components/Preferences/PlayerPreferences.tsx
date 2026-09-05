import type { PropType } from 'vue'
import type { PlayerPreferenceSection } from './sections'
import { defineComponent } from 'vue'
import { usePlayerPreferences } from '@/hooks/usePlayerPreferences'
import { usePreferencesDialog } from './dialog'
import PlayerShortcutsPreferences from './PlayerShortcutsPreferences.vue'

const TABS: PlayerPreferenceSection[] = ['play', 'shortcuts']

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
      validator: (value: PlayerPreferenceSection) => TABS.includes(value),
    },
    tabs: {
      type: Boolean,
      default: true,
    },
  },

  emits: {
    'update:tab': (_tab: PlayerPreferenceSection) => true,
  },

  setup(props, { emit }) {
    const preferences = usePlayerPreferences()

    return () => (
      <div class="flex min-h-0 flex-col gap-5">
        {props.tabs && (
          <div role="tablist" aria-label="播放器偏好分类" class="tabs tabs-border">
            <button
              type="button"
              role="tab"
              class={['tab', props.tab === 'play' && 'tab-active font-medium']}
              aria-selected={props.tab === 'play'}
              onClick={() => emit('update:tab', 'play')}
            >
              播放
            </button>
            <button
              type="button"
              role="tab"
              class={['tab', props.tab === 'shortcuts' && 'tab-active font-medium']}
              aria-selected={props.tab === 'shortcuts'}
              onClick={() => emit('update:tab', 'shortcuts')}
            >
              快捷键
            </button>
          </div>
        )}

        {props.tab === 'play' && (
          <div class="flex flex-col gap-6">
            <section>
              <h3 class="text-base-content text-sm font-medium">控制</h3>
              <div class="bg-base-content/5 divide-base-content/10 mt-3 divide-y rounded-xl px-3">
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
                    <span class="text-base-content text-sm font-medium">{setting.label}</span>
                    <span class="input input-sm bg-base-100 border-base-content/20 w-30">
                      <input
                        type="number"
                        aria-label={setting.label}
                        min={setting.min}
                        max={setting.max}
                        step={setting.step}
                        value={preferences.value[setting.key]}
                        onInput={event => preferences.value[setting.key] = Number((event.target as HTMLInputElement).value)}
                      />
                      {setting.suffix && <span>{setting.suffix}</span>}
                    </span>
                  </label>
                ))}
              </div>
            </section>

            <section>
              <h3 class="text-base-content text-sm font-medium">预览图</h3>
              <div class="bg-base-content/5 divide-base-content/10 mt-3 divide-y rounded-xl px-3">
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
                  <span class="text-base-content text-sm font-medium">最大采样间隔</span>
                  <select
                    aria-label="最大采样间隔"
                    class="select select-bordered select-sm bg-base-100 w-30 appearance-none"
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
