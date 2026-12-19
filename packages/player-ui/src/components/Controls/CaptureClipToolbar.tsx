import type { CaptureClipFormat, CaptureVideoSourceOption, GifQualityPreset } from '@115master/player-features'
import {
  formatTimeWithTenths,
  GIF_QUALITY_PRESET_LIST,
} from '@115master/player-features'
import { Button, Popup, SegmentedControl, Switch } from '@115master/ui'
import { computed, defineComponent, nextTick, shallowRef, useId } from 'vue'
import { usePlayerContext } from '../../hooks/usePlayerProvide'
import { I, Icon } from '../../icons'
import { PLAYER_CONTROL_PANEL_GAP, STOP_CONTROL_ACTIVATION_KEYS, stopControlActivationShortcut } from './PlayerControlSurface'

const FORMAT_OPTIONS: readonly { value: CaptureClipFormat, label: string }[] = [
  { value: 'video', label: '视频' },
  { value: 'gif', label: 'GIF' },
]

const NUDGE_STEPS = [-1, -0.2, 0.2, 1] as const
const NUDGE_POPUP_GAP = PLAYER_CONTROL_PANEL_GAP + 6
const SELECTED_OPTION_CLASS = 'bg-primary/14 font-semibold text-[color-mix(in_oklab,var(--color-primary)_68%,var(--color-base-content))]'

function stopSegmentedArrowShortcut(event: KeyboardEvent) {
  if (event.altKey || event.ctrlKey || event.metaKey)
    return
  if (event.key === 'ArrowLeft' || event.key === 'ArrowRight' || event.key === 'ArrowUp' || event.key === 'ArrowDown')
    event.stopPropagation()
}

function formatVideoOptionQuality(option: CaptureVideoSourceOption): string {
  const { displayQuality, name, quality } = option.source
  if (displayQuality !== undefined && String(displayQuality).trim())
    return String(displayQuality)
  if (name.trim())
    return name
  return quality ? `${quality}P` : '默认画质'
}

export default defineComponent({
  name: 'CaptureClipToolbar',

  setup() {
    const { capture, controls, shortcuts } = usePlayerContext()

    const toolbarCapsuleRef = shallowRef<HTMLElement>()
    const startAnchor = shallowRef<HTMLElement>()
    const endAnchor = shallowRef<HTMLElement>()
    const activeNudge = shallowRef<'start' | 'end' | null>(null)
    const optionsOpen = shallowRef(false)
    const optionsPopupId = useId()
    const hasOpenPopover = computed(() => optionsOpen.value || activeNudge.value !== null)

    const loopTip = computed(() => {
      const tip = shortcuts.getShortcutsTip('clipToggleLoop')
      return tip ? `区间循环试看 (${tip})` : '区间循环试看'
    })

    const primaryLabel = computed(() =>
      capture.clipFormat.value === 'video' ? '保存片段' : '生成 GIF',
    )

    const primaryDisabled = computed(() =>
      !capture.clipValidation.value.valid || capture.isBusy.value,
    )

    function toggleNudge(side: 'start' | 'end') {
      optionsOpen.value = false
      activeNudge.value = activeNudge.value === side ? null : side
    }

    let blurOptionsOnClose = false

    function toggleOptions() {
      activeNudge.value = null
      blurOptionsOnClose = false
      optionsOpen.value = !optionsOpen.value
    }

    function handleOptionsClosed() {
      if (!blurOptionsOnClose)
        return
      blurOptionsOnClose = false
      void nextTick(() => {
        const active = document.activeElement
        if (active instanceof HTMLElement && toolbarCapsuleRef.value?.contains(active))
          active.blur()
      })
    }

    function closeOptionsAfterSelect(event: MouseEvent) {
      blurOptionsOnClose = event.detail > 0
      optionsOpen.value = false
    }

    function selectGifPreset(preset: GifQualityPreset, event: MouseEvent) {
      capture.gifPreset.value = preset
      closeOptionsAfterSelect(event)
    }

    function selectClipSource(url: string, event: MouseEvent) {
      capture.selectClipSource(url)
      closeOptionsAfterSelect(event)
    }

    function applyNudge(side: 'start' | 'end', delta: number) {
      if (side === 'start')
        capture.nudgeClipStart(delta)
      else
        capture.nudgeClipEnd(delta)
    }

    function applySetCurrent(side: 'start' | 'end') {
      if (side === 'start')
        capture.setClipStartAtCurrent()
      else
        capture.setClipEndAtCurrent()
    }

    function renderNudgePopup(side: 'start' | 'end', anchor: HTMLElement | undefined) {
      const isStart = side === 'start'
      return (
        <Popup
          open={activeNudge.value === side}
          onUpdate:open={(open) => {
            if (!open && activeNudge.value === side)
              activeNudge.value = null
          }}
          anchor={anchor}
          placement="bottom"
          gap={NUDGE_POPUP_GAP}
          aria-label={isStart ? '微调 A 点时间' : '微调 B 点时间'}
          material="none"
          class="flex"
        >
          <div
            data-app-capture-nudge={side}
            class="ui-surface-floating flex items-center gap-1 rounded-xl p-1.5 whitespace-nowrap"
          >
            {NUDGE_STEPS.slice(0, 2).map(step => (
              <Button
                key={step}
                size="xs"
                variant="ghost"
                class="bg-base-content/8 hover:bg-base-content/16 h-7 rounded-md px-2 text-xs font-medium"
                onClick={() => applyNudge(side, step)}
                {...STOP_CONTROL_ACTIVATION_KEYS}
              >
                {step}
                s
              </Button>
            ))}
            <Button
              size="xs"
              variant="soft"
              color="primary"
              class="h-7 rounded-md px-2 text-xs font-semibold"
              onClick={() => {
                applySetCurrent(side)
                activeNudge.value = null
              }}
              {...STOP_CONTROL_ACTIVATION_KEYS}
            >
              设为当前
            </Button>
            {NUDGE_STEPS.slice(2).map(step => (
              <Button
                key={step}
                size="xs"
                variant="ghost"
                class="bg-base-content/8 hover:bg-base-content/16 h-7 rounded-md px-2 text-xs font-medium"
                onClick={() => applyNudge(side, step)}
                {...STOP_CONTROL_ACTIVATION_KEYS}
              >
                +
                {step}
                s
              </Button>
            ))}
          </div>
        </Popup>
      )
    }

    function renderOptionsContent() {
      if (capture.clipFormat.value === 'gif') {
        return (
          <div class="flex flex-col gap-1 p-2">
            <div class="ui-text-muted px-2 py-1 text-xs font-semibold">GIF 画质预设</div>
            <div role="radiogroup" aria-label="GIF 画质预设" class="flex flex-col gap-0.5">
              {GIF_QUALITY_PRESET_LIST.map((preset) => {
                const selected = capture.gifPreset.value === preset.key
                return (
                  <button
                    key={preset.key}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    class={[
                      'hover:bg-base-content/10 flex min-h-8.5 w-full cursor-pointer items-center justify-between rounded-lg px-2 text-xs transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-current',
                      selected && SELECTED_OPTION_CLASS,
                    ]}
                    onClick={(event: MouseEvent) => selectGifPreset(preset.key as GifQualityPreset, event)}
                    onKeydown={stopControlActivationShortcut}
                    onKeyup={stopControlActivationShortcut}
                  >
                    <span>{preset.label}</span>
                    <span class="ui-font-time ui-text-muted font-normal">{preset.detail}</span>
                  </button>
                )
              })}
            </div>
            {capture.hasActiveSubtitle.value && (
              <>
                <div class="bg-base-content/10 my-1 h-px" />
                <label class="flex min-h-8 items-center justify-between gap-2 px-2 text-xs">
                  <span class="opacity-80">包含字幕</span>
                  <Switch
                    size="sm"
                    aria-label="GIF 包含字幕"
                    modelValue={capture.includeSubtitle.value}
                    onUpdate:modelValue={value => capture.includeSubtitle.value = value}
                  />
                </label>
              </>
            )}
          </div>
        )
      }

      const { active, options } = capture.videoClipCapabilities.value
      const sourceOptions = active.kind === 'unsupported'
        ? []
        : (options.length > 0 ? options : [active])

      return (
        <div class="flex flex-col gap-1 p-2">
          <div class="ui-text-muted px-2 py-1 text-xs font-semibold">导出方式与画质</div>
          {active.kind === 'unsupported'
            ? (
                <div class="mx-1 mb-1 space-y-2 rounded-lg bg-[color-mix(in_oklab,var(--color-warning)_var(--x-player-warning-fill),transparent)] p-2.5 text-xs text-(--x-player-warning-fg)">
                  <p class="leading-relaxed">{active.reason}</p>
                  {capture.canAccelerateTranscode.value && (
                    <Button
                      size="xs"
                      variant="solid"
                      color="primary"
                      class="w-full rounded-lg"
                      onClick={() => {
                        optionsOpen.value = false
                        void capture.accelerateTranscode()
                      }}
                    >
                      云端转码加速
                    </Button>
                  )}
                </div>
              )
            : (
                <div role="radiogroup" aria-label="导出方式与画质" class="flex flex-col gap-0.5">
                  {sourceOptions.map((option) => {
                    const selected = active.source.url === option.source.url
                    const modeLabel = option.kind === 'hls' ? 'HLS 无损快切' : 'MP4 无损快切'
                    const qualityLabel = formatVideoOptionQuality(option)
                    return (
                      <button
                        key={option.source.url}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        title={option.detail}
                        class={[
                          'hover:bg-base-content/10 flex min-h-8.5 w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-2 text-xs transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-current',
                          selected && SELECTED_OPTION_CLASS,
                        ]}
                        onClick={(event: MouseEvent) => selectClipSource(option.source.url, event)}
                        onKeydown={stopControlActivationShortcut}
                        onKeyup={stopControlActivationShortcut}
                      >
                        <span class="truncate">{modeLabel}</span>
                        <span class="ui-font-time ui-text-muted shrink-0 font-normal">{qualityLabel}</span>
                      </button>
                    )
                  })}
                </div>
              )}
        </div>
      )
    }

    return () => {
      const validation = capture.clipValidation.value
      const dockOffset = capture.hasActiveDock.value ? ' + 48px' : ''
      return (
        <div
          ref={controls.clipToolbarRef}
          data-app-capture-clip-toolbar=""
          class="ui-z-elevated pointer-events-none absolute inset-x-4 top-4 flex flex-col items-center gap-1.5 transition-transform duration-200 ease-[var(--ui-ease-move)] motion-reduce:transition-none"
          style={{ transform: `translateY(calc(max(0px, calc(var(--x-player-safe-area-top, 0px) - 0.75rem))${dockOffset}))` }}
        >
          <div
            ref={toolbarCapsuleRef}
            data-app-capture-toolbar-capsule=""
            class="ui-surface-floating pointer-events-auto flex max-w-full items-center gap-1.5 rounded-full px-2 py-1.5 @max-[48rem]/player:flex-wrap @max-[48rem]/player:justify-center @max-[48rem]/player:rounded-2xl"
          >
            <div class="flex items-center gap-1">
              <button
                ref={startAnchor}
                type="button"
                data-app-capture-point="start"
                aria-label={`起点 A ${formatTimeWithTenths(capture.clipRange.value.start)}`}
                aria-expanded={activeNudge.value === 'start'}
                title="单击微调，双击设为当前播放时间 (I)"
                class={[
                  'bg-base-content/8 hover:bg-base-content/14 inline-flex h-7.5 cursor-pointer items-center gap-1.5 rounded-full px-2.5 text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-current',
                  activeNudge.value === 'start' && 'bg-base-content/18',
                ]}
                onClick={() => toggleNudge('start')}
                onDblclick={() => {
                  activeNudge.value = null
                  capture.setClipStartAtCurrent()
                }}
                onKeydown={stopControlActivationShortcut}
                onKeyup={stopControlActivationShortcut}
              >
                <span class="bg-primary inline-flex size-4 items-center justify-center rounded text-[10px] font-bold text-white">
                  A
                </span>
                <span class="ui-font-time">{formatTimeWithTenths(capture.clipRange.value.start)}</span>
              </button>

              <span class="text-xs opacity-45" aria-hidden="true">→</span>

              <button
                ref={endAnchor}
                type="button"
                data-app-capture-point="end"
                aria-label={`终点 B ${formatTimeWithTenths(capture.clipRange.value.end)}`}
                aria-expanded={activeNudge.value === 'end'}
                title="单击微调，双击设为当前播放时间 (O)"
                class={[
                  'bg-base-content/8 hover:bg-base-content/14 inline-flex h-7.5 cursor-pointer items-center gap-1.5 rounded-full px-2.5 text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-current',
                  activeNudge.value === 'end' && 'bg-base-content/18',
                ]}
                onClick={() => toggleNudge('end')}
                onDblclick={() => {
                  activeNudge.value = null
                  capture.setClipEndAtCurrent()
                }}
                onKeydown={stopControlActivationShortcut}
                onKeyup={stopControlActivationShortcut}
              >
                <span class="bg-primary inline-flex size-4 items-center justify-center rounded text-[10px] font-bold text-white">
                  B
                </span>
                <span class="ui-font-time">{formatTimeWithTenths(capture.clipRange.value.end)}</span>
              </button>

              <span
                data-app-capture-duration=""
                class="ui-font-time px-1 text-xs opacity-65"
              >
                {capture.clipDuration.value.toFixed(1)}
                s
              </span>
            </div>

            <span class="bg-base-content/12 h-4 w-px shrink-0 @max-[48rem]/player:hidden" aria-hidden="true" />

            <Button
              size="xs"
              variant={capture.clipLooping.value ? 'soft' : 'ghost'}
              color={capture.clipLooping.value ? 'primary' : undefined}
              shape="circle"
              class="size-7.5 min-h-0 min-w-0"
              title={loopTip.value}
              aria-label="区间循环试看"
              aria-pressed={capture.clipLooping.value}
              data-app-capture-loop=""
              onClick={() => {
                activeNudge.value = null
                optionsOpen.value = false
                capture.toggleClipLoop()
              }}
              {...STOP_CONTROL_ACTIVATION_KEYS}
            >
              <Icon name={I.TRANSFORM} size="sm" aria-hidden="true" />
            </Button>

            <SegmentedControl<CaptureClipFormat>
              size="sm"
              aria-label="截取输出格式"
              options={FORMAT_OPTIONS}
              modelValue={capture.clipFormat.value}
              onUpdate:modelValue={value => capture.clipFormat.value = value}
              onKeydown={stopSegmentedArrowShortcut}
              onKeyup={stopSegmentedArrowShortcut}
            />

            <Button
              size="xs"
              variant={optionsOpen.value ? 'soft' : 'ghost'}
              shape="circle"
              class="size-7.5 min-h-0 min-w-0"
              title="截取参数与来源"
              aria-label="截取参数与来源"
              aria-haspopup="dialog"
              aria-expanded={optionsOpen.value}
              aria-controls={optionsPopupId}
              data-app-capture-options=""
              onClick={toggleOptions}
            >
              <Icon name={I.OPTIONS} size="sm" aria-hidden="true" />
            </Button>

            <Button
              size="sm"
              variant="solid"
              color="primary"
              class="h-7.5 rounded-full px-3 text-xs font-semibold"
              disabled={primaryDisabled.value}
              data-app-capture-export=""
              onClick={() => void capture.exportClip()}
              {...STOP_CONTROL_ACTIVATION_KEYS}
            >
              {primaryLabel.value}
            </Button>

            <Button
              size="xs"
              variant="ghost"
              shape="circle"
              class="size-7.5 min-h-0 min-w-0 opacity-75 hover:opacity-100"
              title="退出片段截取 (X)"
              aria-label="退出片段截取"
              data-app-capture-exit=""
              onClick={capture.exitClipMode}
              {...STOP_CONTROL_ACTIVATION_KEYS}
            >
              <Icon name={I.CLOSE} size="sm" aria-hidden="true" />
            </Button>
          </div>

          {validation.message && !hasOpenPopover.value && (
            <div
              data-app-capture-validation={validation.severity}
              role="status"
              class="ui-surface-floating pointer-events-auto inline-flex max-w-full items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium text-(--x-player-warning-fg)"
            >
              <Icon name={I.TOAST_WARNING} size="sm" class="shrink-0" aria-hidden="true" />
              <span class="truncate">{validation.message}</span>
            </div>
          )}

          {renderNudgePopup('start', startAnchor.value)}
          {renderNudgePopup('end', endAnchor.value)}

          <Popup
            {...{ id: optionsPopupId }}
            open={optionsOpen.value}
            onUpdate:open={value => optionsOpen.value = value}
            anchor={toolbarCapsuleRef.value}
            placement="bottom-end"
            gap={PLAYER_CONTROL_PANEL_GAP}
            aria-label="截取参数与来源"
            material="none"
            class="flex w-60 max-w-[calc(100vw-1.25rem)]"
            onClosed={handleOptionsClosed}
          >
            <div class="ui-surface-floating w-full overflow-hidden rounded-2xl">
              {renderOptionsContent()}
            </div>
          </Popup>
        </div>
      )
    }
  },
})
