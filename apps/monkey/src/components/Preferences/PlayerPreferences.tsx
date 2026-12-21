import type { GifQualityPreset } from '@115master/player-features'
import type { PreferredPlayerCore } from '@115master/player-session'
import type { FieldRowSlotProps, SelectOption } from '@115master/ui'
import type { PropType } from 'vue'
import type { PlayerPreferenceSection } from './sections'
import type { ThumbnailQuality } from '@/preferences/thumbnailQuality'
import { GIF_QUALITY_PRESET_LIST } from '@115master/player-features'
import { AVPLAYER_ENABLED_EXTENSIONS, PlayerCoreType } from '@115master/player-session'
import { FieldGroup, FieldRow, Input, Select, Switch, vScrollFade } from '@115master/ui'
import { defineComponent, ref } from 'vue'
import { usePlayerPreferences } from '@/hooks/usePlayerPreferences'
import { THUMBNAIL_QUALITY_OPTIONS } from '@/preferences/thumbnailQuality'
import { AUTO_PLAY_NEXT_COUNTDOWN } from '@/utils/playerPreferences'
import { usePreferencesDialog } from './dialog'
import PlayerShortcutsPreferences from './PlayerShortcutsPreferences'
import { PreferenceHelp } from './PreferenceHelp'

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

const PREFERRED_CORE_OPTIONS: readonly SelectOption<PreferredPlayerCore>[] = [
  { value: 'auto', label: '自动（推荐）' },
  { value: PlayerCoreType.AvPlayer, label: 'AvPlayer' },
  { value: PlayerCoreType.Mp4, label: 'xgplayer-mp4' },
  { value: PlayerCoreType.Native, label: 'Native' },
]

const AVPLAYER_FORMATS = AVPLAYER_ENABLED_EXTENSIONS.map(ext => ext.toUpperCase()).join('、')

const PREFERRED_CORE_HINT: Partial<Record<PreferredPlayerCore, string>> = {
  auto: `原画默认优先使用 AvPlayer（${AVPLAYER_FORMATS}），其余格式使用浏览器原生播放。`,
  [PlayerCoreType.Mp4]: '适用于 MP4 和部分 MOV 文件。',
  [PlayerCoreType.AvPlayer]: `目前适用于 ${AVPLAYER_FORMATS}；ISO 支持未加密蓝光/DVD 的默认标题播放，不支持光盘菜单。`,
}

const THUMBNAIL_SAMPLING_INTERVAL_OPTIONS: readonly SelectOption<number>[] = [30, 60, 120].map(value => ({
  value,
  label: `${value} S`,
}))

const PROGRESS_BAR_LAYOUT_OPTIONS: readonly SelectOption<'separate' | 'compact'>[] = [
  { value: 'separate', label: '独立' },
  { value: 'compact', label: '紧凑' },
]

const GIF_QUALITY_OPTIONS: readonly SelectOption<GifQualityPreset>[] = GIF_QUALITY_PRESET_LIST.map(preset => ({
  value: preset.key,
  label: `${preset.label}（${preset.detail}）`,
}))

const CONTROL_TOGGLES = [
  { key: 'showSearch', label: '显示搜索' },
  { key: 'showMagnetDownload', label: '显示离线下载入口' },
  { key: 'showUploadTasks', label: '显示上传任务' },
] as const

const PlayerPreferences = defineComponent({
  name: 'PlayerPreferences',

  directives: { 'scroll-fade': vScrollFade },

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
      <div class="flex min-h-0 flex-1 flex-col sm:h-full">
        {props.tab === 'play' && (
          <div v-scroll-fade={true} class="flex flex-col gap-7 sm:min-h-0 sm:flex-1 sm:overflow-y-auto sm:overscroll-y-none sm:p-6">
            <FieldGroup title="控制">
              <FieldRow label="自动播放">
                {{
                  labelAddon: () => (
                    <PreferenceHelp title="自动播放帮助">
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
                    </PreferenceHelp>
                  ),
                  default: ({ id }: FieldRowSlotProps) => (
                    <Switch
                      id={id}
                      size="sm"
                      modelValue={preferences.value.autoPlay}
                      onUpdate:modelValue={value => preferences.value.autoPlay = value}
                    />
                  ),
                }}
              </FieldRow>

              <FieldRow label="缓冲过久时自动切换" description="长时间无法播放时，自动尝试其他播放方式，必要时降低画质。">
                {({ id, describedBy }: FieldRowSlotProps) => (
                  <Switch
                    id={id}
                    size="sm"
                    aria-describedby={describedBy}
                    modelValue={preferences.value.autoSwitchOnBuffering}
                    onUpdate:modelValue={value => preferences.value.autoSwitchOnBuffering = value}
                  />
                )}
              </FieldRow>

              <FieldRow label="自动播放下一集">
                {({ id }: FieldRowSlotProps) => (
                  <Switch
                    id={id}
                    size="sm"
                    modelValue={preferences.value.autoPlayNext}
                    onUpdate:modelValue={value => preferences.value.autoPlayNext = value}
                  />
                )}
              </FieldRow>
              <FieldRow
                label="倒计时"
                indent
                error={countdownError.value ? '请输入 1–60 的整数秒' : undefined}
              >
                {({ id, describedBy, invalid }: FieldRowSlotProps) => (
                  <Input
                    id={id}
                    size="sm"
                    class="w-30 shrink-0 text-right tabular-nums"
                    type="number"
                    aria-label="自动播放下一集倒计时"
                    aria-describedby={describedBy}
                    aria-invalid={invalid || undefined}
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
                )}
              </FieldRow>

              {NUMBERS.map(setting => (
                <FieldRow key={setting.key} label={setting.label}>
                  {({ id }: FieldRowSlotProps) => (
                    <Input
                      id={id}
                      size="sm"
                      class="w-30 shrink-0 text-right tabular-nums"
                      type="number"
                      min={setting.min}
                      max={setting.max}
                      step={setting.step}
                      value={preferences.value[setting.key]}
                      onChange={(event) => {
                        const input = event.target as HTMLInputElement
                        if (input.value !== '' && input.validity.valid)
                          preferences.value[setting.key] = input.valueAsNumber
                        input.value = String(preferences.value[setting.key])
                      }}
                    >
                      {{ suffix: () => <span class="w-3 shrink-0 text-left">{setting.suffix}</span> }}
                    </Input>
                  )}
                </FieldRow>
              ))}
            </FieldGroup>

            <FieldGroup title="播放核心">
              <FieldRow label="首选播放核心">
                {{
                  labelAddon: () => (
                    <PreferenceHelp title="播放核心帮助">
                      <div class="ui-text-muted space-y-2 p-3 text-sm sm:max-w-72">
                        <p>原画优先使用所选核心，不适用或播放失败时自动切换。下次加载视频时生效。</p>
                        {PREFERRED_CORE_HINT[preferences.value.preferredCore] && (
                          <p>{PREFERRED_CORE_HINT[preferences.value.preferredCore]}</p>
                        )}
                        <p>播放转码流（HLS）时优先使用 HLS.js，浏览器支持原生 HLS 时可回退。原画无法播放时会尝试可用的转码流。</p>
                      </div>
                    </PreferenceHelp>
                  ),
                  default: ({ id }: FieldRowSlotProps) => (
                    <Select<PreferredPlayerCore>
                      id={id}
                      size="sm"
                      class="w-40 max-w-3/5 shrink-0"
                      options={PREFERRED_CORE_OPTIONS}
                      modelValue={preferences.value.preferredCore}
                      onUpdate:modelValue={value => preferences.value.preferredCore = value}
                    />
                  ),
                }}
              </FieldRow>
            </FieldGroup>

            <FieldGroup title="预览图">
              <FieldRow label="预览画质">
                {{
                  labelAddon: () => (
                    <PreferenceHelp title="预览画质帮助" text="自动根据窗口大小选择画质。" />
                  ),
                  default: ({ id }: FieldRowSlotProps) => (
                    <Select<ThumbnailQuality>
                      id={id}
                      size="sm"
                      class="w-30 shrink-0"
                      options={THUMBNAIL_QUALITY_OPTIONS}
                      modelValue={preferences.value.thumbnailQuality}
                      onUpdate:modelValue={value => preferences.value.thumbnailQuality = value}
                    />
                  ),
                }}
              </FieldRow>

              <FieldRow label="全片后台预加载">
                {({ id }: FieldRowSlotProps) => (
                  <Switch
                    id={id}
                    size="sm"
                    modelValue={preferences.value.autoLoadThumbnails}
                    onUpdate:modelValue={value => preferences.value.autoLoadThumbnails = value}
                  />
                )}
              </FieldRow>

              <FieldRow label="最大采样间隔">
                {({ id }: FieldRowSlotProps) => (
                  <Select<number>
                    id={id}
                    size="sm"
                    class="w-30 shrink-0 text-right tabular-nums"
                    options={THUMBNAIL_SAMPLING_INTERVAL_OPTIONS}
                    modelValue={preferences.value.thumbnailsSamplingInterval}
                    onUpdate:modelValue={value => preferences.value.thumbnailsSamplingInterval = value}
                  />
                )}
              </FieldRow>
            </FieldGroup>

            <FieldGroup title="截图 / 截取">
              <FieldRow label="截图后自动保存到本地">
                {({ id }: FieldRowSlotProps) => (
                  <Switch
                    id={id}
                    size="sm"
                    modelValue={preferences.value.captureAutoSave}
                    onUpdate:modelValue={value => preferences.value.captureAutoSave = value}
                  />
                )}
              </FieldRow>

              <FieldRow label="截图与 GIF 包含字幕">
                {({ id }: FieldRowSlotProps) => (
                  <Switch
                    id={id}
                    size="sm"
                    modelValue={preferences.value.captureIncludeSubtitle}
                    onUpdate:modelValue={value => preferences.value.captureIncludeSubtitle = value}
                  />
                )}
              </FieldRow>

              <FieldRow label="GIF 画质预设">
                {({ id }: FieldRowSlotProps) => (
                  <Select<GifQualityPreset>
                    id={id}
                    size="sm"
                    class="w-44 max-w-3/5 shrink-0"
                    options={GIF_QUALITY_OPTIONS}
                    modelValue={preferences.value.captureGifPreset}
                    onUpdate:modelValue={value => preferences.value.captureGifPreset = value}
                  />
                )}
              </FieldRow>
            </FieldGroup>
          </div>
        )}

        {props.tab === 'controls' && (
          <div v-scroll-fade={true} class="flex flex-col gap-7 sm:min-h-0 sm:flex-1 sm:overflow-y-auto sm:overscroll-y-none sm:p-6">
            <FieldGroup label="控制栏">
              <FieldRow label="进度条布局">
                {({ id }: FieldRowSlotProps) => (
                  <Select<'separate' | 'compact'>
                    id={id}
                    size="sm"
                    class="w-30 shrink-0"
                    options={PROGRESS_BAR_LAYOUT_OPTIONS}
                    modelValue={preferences.value.progressBarLayout}
                    onUpdate:modelValue={value => preferences.value.progressBarLayout = value}
                  />
                )}
              </FieldRow>

              {CONTROL_TOGGLES.map(item => (
                <FieldRow key={item.key} label={item.label}>
                  {({ id }: FieldRowSlotProps) => (
                    <Switch
                      id={id}
                      size="sm"
                      modelValue={preferences.value[item.key]}
                      onUpdate:modelValue={value => preferences.value[item.key] = value}
                    />
                  )}
                </FieldRow>
              ))}
            </FieldGroup>
          </div>
        )}

        {props.tab === 'shortcuts' && <PlayerShortcutsPreferences />}
      </div>
    )
  },
})

export default PlayerPreferences
