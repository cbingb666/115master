import type { ResponsivePanelTrigger } from '@115master/ui'
import type { PropType } from 'vue'
import type { PlayerPreferenceSection } from './sections'
import type { PreferredPlayerCore } from '@/components/XPlayer/hooks/playerCore/types'
import { Button, Input, ResponsivePanel } from '@115master/ui'
import { defineComponent, ref } from 'vue'
import { PlayerCoreType } from '@/components/XPlayer/hooks/playerCore/types'
import { normalizeThumbnailQuality, THUMBNAIL_QUALITY_OPTIONS } from '@/components/XPlayer/thumbnailQuality'
import { usePlayerPreferences } from '@/hooks/usePlayerPreferences'
import { I, Icon } from '@/icons'
import { AUTO_PLAY_NEXT_COUNTDOWN } from '@/utils/playerPreferences'
import { usePreferencesDialog } from './dialog'
import PlayerShortcutsPreferences from './PlayerShortcutsPreferences'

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
    const countdownError = ref(false)

    return () => (
      <div class="app-player-preferences flex min-h-0 flex-col sm:h-full">
        {props.tab === 'play' && (
          <div class="app-field-soft flex flex-col gap-7 sm:mr-2 sm:min-h-0 sm:flex-1 sm:overflow-y-auto sm:pt-6 sm:pr-4 sm:pb-6 sm:pl-6 sm:[scrollbar-gutter:stable]">
            <section>
              <h3 class="ui-text-muted mb-2 px-3 text-xs font-medium">控制</h3>
              <div class="divide-base-content/6 divide-y rounded-xl bg-[color-mix(in_oklab,var(--ui-field-surface)_50%,var(--ui-surface-bg,var(--color-base-100)))] px-3 sm:rounded-lg">
                <div class="flex min-h-13 items-center justify-between gap-4 py-2.5">
                  <div class="text-base-content flex min-w-0 flex-1 items-center gap-1 text-sm">
                    <span>自动播放</span>
                    <ResponsivePanel title="自动播放帮助" placement="bottom-start">
                      {{
                        target: (trigger: ResponsivePanelTrigger) => (
                          <Button {...trigger} variant="ghost" size="xs" shape="circle" class="ui-text-muted">
                            <Icon name={I.QA} size="sm" aria-hidden="true" />
                          </Button>
                        ),
                        default: () => (
                          <div class="space-y-2 p-3 text-sm">
                            <p class="ui-text-muted">进入播放页后自动开始播放。</p>
                            <a
                              class="link link-hover"
                              href="https://github.com/cbingb666/115master/discussions/206"
                              target="_blank"
                              rel="noopener noreferrer"
                            >
                              如何开启声音？
                            </a>
                          </div>
                        ),
                      }}
                    </ResponsivePanel>
                  </div>
                  <input
                    type="checkbox"
                    aria-label="自动播放"
                    class="toggle toggle-sm toggle-primary"
                    checked={preferences.value.autoPlay}
                    onChange={event => preferences.value.autoPlay = (event.target as HTMLInputElement).checked}
                  />
                </div>

                <div>
                  <div class="flex min-h-13 items-center justify-between gap-4 py-2.5">
                    <span class="text-base-content min-w-0 flex-1 text-sm">自动播放下一集</span>
                    <input
                      type="checkbox"
                      aria-label="自动播放下一集"
                      class="toggle toggle-sm toggle-primary"
                      checked={preferences.value.autoPlayNext}
                      onChange={event => preferences.value.autoPlayNext = (event.target as HTMLInputElement).checked}
                    />
                  </div>
                  <label class="flex min-h-13 items-center justify-between gap-4 py-2.5">
                    <span class="text-base-content min-w-0 flex-1 pl-4 text-sm">倒计时</span>
                    <Input
                      size="sm"
                      class="w-30 shrink-0 text-right tabular-nums"
                      type="number"
                      aria-label="自动播放下一集倒计时"
                      aria-describedby={countdownError.value ? 'auto-next-countdown-error' : undefined}
                      min={AUTO_PLAY_NEXT_COUNTDOWN.minSeconds}
                      max={AUTO_PLAY_NEXT_COUNTDOWN.maxSeconds}
                      step={1}
                      disabled={!preferences.value.autoPlayNext}
                      value={preferences.value.autoPlayNextCountdownSeconds}
                      onChange={(event) => {
                        const input = event.target as HTMLInputElement
                        countdownError.value = input.value === '' || !input.validity.valid
                        if (!countdownError.value)
                          preferences.value.autoPlayNextCountdownSeconds = input.valueAsNumber
                        input.value = String(preferences.value.autoPlayNextCountdownSeconds)
                      }}
                    >
                      {{ suffix: () => <span class="w-3 shrink-0 text-left">秒</span> }}
                    </Input>
                  </label>
                  {countdownError.value && <p id="auto-next-countdown-error" role="status" class="text-error pb-2 pl-4 text-xs">请输入 1–60 的整数秒</p>}
                </div>

                {NUMBERS.map(setting => (
                  <label key={setting.key} class="flex min-h-13 items-center justify-between gap-4 py-2.5">
                    <span class="text-base-content min-w-0 flex-1 text-sm">{setting.label}</span>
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
              <h3 class="ui-text-muted mb-2 px-3 text-xs font-medium">播放核心</h3>
              <div class="divide-base-content/6 divide-y rounded-xl bg-[color-mix(in_oklab,var(--ui-field-surface)_50%,var(--ui-surface-bg,var(--color-base-100)))] px-3 sm:rounded-lg">
                <div class="flex min-h-13 items-center justify-between gap-4 py-2.5">
                  <div class="text-base-content flex min-w-0 flex-1 items-center gap-1 text-sm">
                    <span>首选播放核心</span>
                    <ResponsivePanel title="播放核心帮助" placement="bottom-start">
                      {{
                        target: (trigger: ResponsivePanelTrigger) => (
                          <Button {...trigger} variant="ghost" size="xs" shape="circle" class="ui-text-muted">
                            <Icon name={I.QA} size="sm" aria-hidden="true" />
                          </Button>
                        ),
                        default: () => (
                          <div class="ui-text-muted space-y-2 p-3 text-sm sm:max-w-72">
                            <p>优先使用所选核心，不适用或播放失败时自动切换。下次加载视频时生效。</p>
                            {preferences.value.preferredCore === PlayerCoreType.Mp4 && <p>适用于 MP4 和部分 MOV 文件</p>}
                            {preferences.value.preferredCore === PlayerCoreType.AvPlayer && <p>目前适用于 MP4、MOV、MKV、AVI、RM、RMVB、WMV、ASF、ISO；ISO 支持未加密蓝光/DVD 的默认标题播放，不支持光盘菜单。</p>}
                          </div>
                        ),
                      }}
                    </ResponsivePanel>
                  </div>
                  <select
                    aria-label="首选播放核心"
                    class="select select-sm w-40 max-w-3/5 shrink-0 appearance-none"
                    value={preferences.value.preferredCore}
                    onChange={event => preferences.value.preferredCore = (event.target as HTMLSelectElement).value as PreferredPlayerCore}
                  >
                    <option value="auto">自动（推荐）</option>
                    <option value={PlayerCoreType.Mp4}>xgplayer-mp4</option>
                    <option value={PlayerCoreType.Native}>Native</option>
                    <option value={PlayerCoreType.AvPlayer}>AvPlayer</option>
                  </select>
                </div>
              </div>
            </section>

            <section>
              <h3 class="ui-text-muted mb-2 px-3 text-xs font-medium">预览图</h3>
              <div class="divide-base-content/6 divide-y rounded-xl bg-[color-mix(in_oklab,var(--ui-field-surface)_50%,var(--ui-surface-bg,var(--color-base-100)))] px-3 sm:rounded-lg">
                <div class="flex min-h-13 items-center justify-between gap-4 py-2.5">
                  <div class="text-base-content flex min-w-0 flex-1 items-center gap-1 text-sm">
                    <span>预览画质</span>
                    <ResponsivePanel title="预览画质帮助" placement="bottom-start">
                      {{
                        target: (trigger: ResponsivePanelTrigger) => (
                          <Button {...trigger} variant="ghost" size="xs" shape="circle" class="ui-text-muted">
                            <Icon name={I.QA} size="sm" aria-hidden="true" />
                          </Button>
                        ),
                        default: () => <p class="ui-text-muted p-3 text-sm">自动根据窗口大小选择画质。</p>,
                      }}
                    </ResponsivePanel>
                  </div>
                  <select
                    aria-label="预览画质"
                    class="select select-sm w-30 shrink-0 appearance-none"
                    value={preferences.value.thumbnailQuality}
                    onChange={(event) => {
                      if (event.target instanceof HTMLSelectElement)
                        preferences.value.thumbnailQuality = normalizeThumbnailQuality(event.target.value)
                    }}
                  >
                    {THUMBNAIL_QUALITY_OPTIONS.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
                  </select>
                </div>

                <div class="flex min-h-13 items-center justify-between gap-4 py-2.5">
                  <span class="text-base-content min-w-0 flex-1 text-sm">全片后台预加载</span>
                  <input
                    type="checkbox"
                    aria-label="全片后台预加载"
                    class="toggle toggle-sm toggle-primary"
                    checked={preferences.value.autoLoadThumbnails}
                    onChange={event => preferences.value.autoLoadThumbnails = (event.target as HTMLInputElement).checked}
                  />
                </div>

                <label class="flex min-h-13 items-center justify-between gap-4 py-2.5">
                  <span class="text-base-content min-w-0 flex-1 text-sm">最大采样间隔</span>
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

        {props.tab === 'controls' && (
          <div class="app-field-soft flex flex-col gap-7 sm:mr-2 sm:min-h-0 sm:flex-1 sm:overflow-y-auto sm:pt-6 sm:pr-4 sm:pb-6 sm:pl-6 sm:[scrollbar-gutter:stable]">
            <section aria-label="控制栏">
              <div class="divide-base-content/6 divide-y rounded-xl bg-[color-mix(in_oklab,var(--ui-field-surface)_50%,var(--ui-surface-bg,var(--color-base-100)))] px-3 sm:rounded-lg">
                <label class="flex min-h-13 items-center justify-between gap-4 py-2.5">
                  <span class="text-base-content min-w-0 flex-1 text-sm">进度条布局</span>
                  <select
                    aria-label="进度条布局"
                    class="select select-sm w-30 shrink-0 appearance-none"
                    value={preferences.value.progressBarLayout}
                    onChange={event => preferences.value.progressBarLayout = (event.target as HTMLSelectElement).value === 'compact' ? 'compact' : 'separate'}
                  >
                    <option value="separate">独立</option>
                    <option value="compact">紧凑</option>
                  </select>
                </label>
                <div class="flex min-h-13 items-center justify-between gap-4 py-2.5">
                  <span class="text-base-content min-w-0 flex-1 text-sm">显示搜索</span>
                  <input
                    type="checkbox"
                    aria-label="显示搜索"
                    class="toggle toggle-sm toggle-primary"
                    checked={preferences.value.showSearch}
                    onChange={event => preferences.value.showSearch = (event.target as HTMLInputElement).checked}
                  />
                </div>
                <div class="flex min-h-13 items-center justify-between gap-4 py-2.5">
                  <span class="text-base-content min-w-0 flex-1 text-sm">显示离线下载入口</span>
                  <input
                    type="checkbox"
                    aria-label="显示离线下载入口"
                    class="toggle toggle-sm toggle-primary"
                    checked={preferences.value.showMagnetDownload}
                    onChange={event => preferences.value.showMagnetDownload = (event.target as HTMLInputElement).checked}
                  />
                </div>
                <div class="flex min-h-13 items-center justify-between gap-4 py-2.5">
                  <span class="text-base-content min-w-0 flex-1 text-sm">显示上传任务</span>
                  <input
                    type="checkbox"
                    aria-label="显示上传任务"
                    class="toggle toggle-sm toggle-primary"
                    checked={preferences.value.showUploadTasks}
                    onChange={event => preferences.value.showUploadTasks = (event.target as HTMLInputElement).checked}
                  />
                </div>
                <div class="flex min-h-13 items-center justify-between gap-4 py-2.5">
                  <span class="text-base-content min-w-0 flex-1 text-sm">显示文件操作</span>
                  <input
                    type="checkbox"
                    aria-label="显示文件操作"
                    class="toggle toggle-sm toggle-primary"
                    checked={preferences.value.showFileActions}
                    onChange={event => preferences.value.showFileActions = (event.target as HTMLInputElement).checked}
                  />
                </div>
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
