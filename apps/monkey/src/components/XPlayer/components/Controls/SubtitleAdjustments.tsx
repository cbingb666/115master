import type { FieldRowSlotProps, InputHandle, SwitchHandle } from '@115master/ui'
import type { SubtitleAppearance } from '@/components/XPlayer/types'
import { Button, FieldGroup, FieldRow, Input, SegmentedControl, SliderRow, Switch } from '@115master/ui'
import { computed, defineComponent, ref, useId, useTemplateRef, watch, withKeys, withModifiers } from 'vue'
import { usePlayerContext } from '@/components/XPlayer/hooks/usePlayerProvide'
import { DEFAULT_SUBTITLE_APPEARANCE, SUBTITLE_OUTLINE_STYLES, SUBTITLE_TEXT_COLORS, subtitleBackgroundEnabled, subtitleOutlineEnabled, subtitleOutlineStyle } from '@/components/XPlayer/subtitleAppearance'
import { I, Icon } from '@/icons'
import SubtitleText from '../Subtitle/SubtitleText'
import styles from './SubtitleAdjustments.module.css'

const groupResetIcon = {
  resetIcon: () => <Icon name={I.RESET} size="sm" aria-hidden="true" />,
}

export default defineComponent({
  name: 'SubtitleAdjustments',

  setup() {
    const ctx = usePlayerContext()
    const { subtitles } = ctx
    const id = useId()
    const delayField = useTemplateRef<InputHandle>('delayField')
    const unifiedSwitch = useTemplateRef<SwitchHandle>('unifiedSwitch')
    const defaultAppearance = DEFAULT_SUBTITLE_APPEARANCE
    const appearance = computed(() => ctx.rootProps.subtitleAppearance ?? defaultAppearance)
    const appearanceIsDefault = computed(() => appearance.value.size === defaultAppearance.size
      && appearance.value.position === defaultAppearance.position
      && subtitleBackgroundEnabled(appearance.value) === subtitleBackgroundEnabled(defaultAppearance)
      && subtitleOutlineEnabled(appearance.value) === subtitleOutlineEnabled(defaultAppearance)
      && subtitleOutlineStyle(appearance.value) === defaultAppearance.outlineStyle
      && (appearance.value.backgroundTransparency ?? defaultAppearance.backgroundTransparency) === defaultAppearance.backgroundTransparency
      && (appearance.value.textColor ?? defaultAppearance.textColor) === defaultAppearance.textColor
      && (appearance.value.backgroundColor ?? defaultAppearance.backgroundColor) === defaultAppearance.backgroundColor
      && (appearance.value.unifiedStyle ?? defaultAppearance.unifiedStyle) === defaultAppearance.unifiedStyle)
    /** 界面使用不透明度，存储保留透明度以延续已有外观。 */
    const backgroundOpacity = computed(() => 100 - (appearance.value.backgroundTransparency ?? defaultAppearance.backgroundTransparency))
    const delayInput = ref<string | number>(String(subtitles.delay.value))
    watch(subtitles.delay, value => delayInput.value = String(value))
    const delayLabel = computed(() => subtitles.delay.value === 0 ? '与视频同步' : `${subtitles.delay.value > 0 ? '延后' : '提前'} ${Math.abs(subtitles.delay.value).toFixed(1)} 秒`)

    function applyDelay() {
      const value = Number(delayInput.value)
      if (String(delayInput.value).trim() && Number.isFinite(value))
        subtitles.adjustDelay(value - subtitles.delay.value)
      delayInput.value = String(subtitles.delay.value)
    }

    function resetDelay() {
      subtitles.resetDelay()
      delayField.value?.focus({ preventScroll: true })
    }

    function resetAppearance() {
      ctx.rootEmit('update:subtitleAppearance', { ...defaultAppearance })
      unifiedSwitch.value?.focus({ preventScroll: true })
    }

    function changeUnifiedStyle(unifiedStyle: boolean) {
      ctx.rootEmit('update:subtitleAppearance', { ...appearance.value, unifiedStyle })
    }

    function changeNumber(key: 'size' | 'position', value: number) {
      if (!Number.isFinite(value))
        return
      const [min, max] = key === 'size' ? [80, 140] : [16, 68]
      ctx.rootEmit('update:subtitleAppearance', { ...appearance.value, [key]: Math.min(max, Math.max(min, value)) })
    }

    function changeOpacity(value: number) {
      if (!Number.isFinite(value))
        return
      ctx.rootEmit('update:subtitleAppearance', { ...appearance.value, backgroundTransparency: 100 - Math.min(100, Math.max(0, value)) })
    }

    function changeTextColor(textColor: typeof SUBTITLE_TEXT_COLORS[number]['value']) {
      ctx.rootEmit('update:subtitleAppearance', { ...appearance.value, textColor })
    }

    function changeColor(key: 'backgroundColor', event: Event) {
      const value = (event.target as HTMLInputElement).value
      if (/^#[\da-f]{6}$/i.test(value))
        ctx.rootEmit('update:subtitleAppearance', { ...appearance.value, [key]: value })
    }

    function changeEffect(key: 'backgroundEnabled' | 'outlineEnabled', enabled: boolean) {
      ctx.rootEmit('update:subtitleAppearance', {
        ...appearance.value,
        backgroundEnabled: subtitleBackgroundEnabled(appearance.value),
        outlineEnabled: subtitleOutlineEnabled(appearance.value),
        outlineStyle: subtitleOutlineStyle(appearance.value),
        [key]: enabled,
      })
    }

    function changeOutlineStyle(outlineStyle: NonNullable<SubtitleAppearance['outlineStyle']>) {
      ctx.rootEmit('update:subtitleAppearance', { ...appearance.value, outlineStyle })
    }

    return () => (
      <div
        role="group"
        aria-label="时间与显示"
        class="space-y-7 py-2"
      >
        <FieldGroup
          title="时间偏移"
          resetLabel="恢复同步"
          resetDisabled={!subtitles.current.value || subtitles.delay.value === 0}
          onReset={resetDelay}
          v-slots={groupResetIcon}
        >
          {subtitles.current.value
            ? (
                <div class="flex items-start gap-3 py-3">
                  <label for={`${id}-delay`} class="text-base-content w-18 shrink-0 py-2 text-sm">字幕时间</label>
                  <div class="min-w-0 flex-1 space-y-2">
                    <div class="flex items-center rounded-lg bg-[var(--ui-field-surface)] p-1">
                      <Button
                        size="sm"
                        variant="ghost"
                        class="h-7 min-h-0 shrink-0 rounded-md"
                        aria-label="提前 0.5 秒"
                        disabled={subtitles.delay.value <= -10}
                        onClick={() => subtitles.adjustDelay(-0.5)}
                      >
                        <span aria-hidden="true">−</span>
                      </Button>
                      <Input
                        id={`${id}-delay`}
                        ref="delayField"
                        modelValue={delayInput.value}
                        onUpdate:modelValue={value => delayInput.value = value}
                        type="number"
                        size="sm"
                        variant="plain"
                        min="-10"
                        max="10"
                        step="0.5"
                        class={[styles.delayInput, 'h-7 min-w-0 flex-1 justify-center gap-1 text-center tabular-nums']}
                        aria-label="时间偏移（秒）"
                        aria-describedby={`${id}-delay-help`}
                        onChange={applyDelay}
                        onKeydown={withKeys(withModifiers(applyDelay, ['prevent']), ['enter'])}
                        v-slots={{
                          suffix: () => (
                            <span aria-hidden="true" class="ui-text-muted text-xs">秒</span>
                          ),
                        }}
                      />
                      <Button
                        size="sm"
                        variant="ghost"
                        class="h-7 min-h-0 shrink-0 rounded-md"
                        aria-label="延后 0.5 秒"
                        disabled={subtitles.delay.value >= 10}
                        onClick={() => subtitles.adjustDelay(0.5)}
                      >
                        <span aria-hidden="true">＋</span>
                      </Button>
                    </div>
                    <p id={`${id}-delay-help`} class="ui-text-muted text-xs leading-5">仅修改使用中的字幕</p>
                    <output
                      aria-label="字幕时间"
                      class="sr-only"
                      aria-live="polite"
                    >
                      {delayLabel.value}
                    </output>
                    {Math.abs(subtitles.delay.value) === 10 && (
                      <p role="status" class="ui-text-muted text-xs">{subtitles.delay.value > 0 ? '已达到延后上限（10 秒）。' : '已达到提前上限（10 秒）。'}</p>
                    )}
                  </div>
                </div>
              )
            : (
                <p class="ui-text-muted py-3 text-center text-xs">请先选择字幕</p>
              )}
        </FieldGroup>
        <FieldGroup
          title="字幕外观"
          resetLabel="恢复显示默认设置"
          resetDisabled={appearanceIsDefault.value}
          onReset={resetAppearance}
          v-slots={groupResetIcon}
        >
          <FieldRow
            label="统一样式"
            description="使用下方外观设置，不保留字幕原有的排版和特效。"
          >
            {{
              default: ({ id: controlId, describedBy }: FieldRowSlotProps) => (
                <Switch
                  id={controlId}
                  ref="unifiedSwitch"
                  size="sm"
                  aria-describedby={describedBy}
                  modelValue={appearance.value.unifiedStyle ?? defaultAppearance.unifiedStyle}
                  onUpdate:modelValue={changeUnifiedStyle}
                />
              ),
            }}
          </FieldRow>
          <div class="py-3">
            <div
              class={[styles.appearancePreview, 'relative h-28 overflow-hidden rounded-lg']}
              aria-label="字幕效果预览"
            >
              <SubtitleText
                text="这是一段字幕预览"
                appearance={appearance.value}
                class="absolute left-1/2 w-max max-w-[calc(100%-1rem)] -translate-x-1/2 rounded px-2 py-1 text-center text-white"
                style={{ fontSize: `${16 * appearance.value.size / 100}px`, bottom: `${appearance.value.position}px` }}
              />
            </div>
          </div>
          <FieldRow label="背景">
            {{
              default: ({ id: controlId }: FieldRowSlotProps) => (
                <Switch
                  id={controlId}
                  size="sm"
                  modelValue={subtitleBackgroundEnabled(appearance.value)}
                  onUpdate:modelValue={enabled => changeEffect('backgroundEnabled', enabled)}
                />
              ),
            }}
          </FieldRow>
          {subtitleBackgroundEnabled(appearance.value) && (
            <>
              <div class="grid min-h-13 grid-cols-[4.5rem_minmax(0,1fr)_3rem] items-center gap-3 py-2.5">
                <label for={`${id}-background-color`} class="text-base-content text-sm">背景颜色</label>
                <input
                  id={`${id}-background-color`}
                  type="color"
                  class="col-span-2 h-9 w-16 cursor-pointer justify-self-end rounded-md bg-[var(--ui-field-surface)] p-1"
                  value={appearance.value.backgroundColor ?? defaultAppearance.backgroundColor}
                  onInput={event => changeColor('backgroundColor', event)}
                />
              </div>
              <SliderRow
                label="背景不透明度"
                modelValue={backgroundOpacity.value}
                min={0}
                max={100}
                step={5}
                formatValue={value => `${value}%`}
                style={{ '--ui-slider-label-width': '6rem', '--ui-slider-value-width': '3rem' }}
                onUpdate:modelValue={changeOpacity}
              />
            </>
          )}
          <FieldRow label="描边">
            {{
              default: ({ id: controlId }: FieldRowSlotProps) => (
                <Switch
                  id={controlId}
                  size="sm"
                  modelValue={subtitleOutlineEnabled(appearance.value)}
                  onUpdate:modelValue={enabled => changeEffect('outlineEnabled', enabled)}
                />
              ),
            }}
          </FieldRow>
          {subtitleOutlineEnabled(appearance.value) && (
            <FieldRow label="描边风格" htmlFor={false}>
              {{
                default: () => (
                  <SegmentedControl
                    size="sm"
                    aria-label="描边风格"
                    class="w-44 shrink-0 grid-flow-row grid-cols-2"
                    options={SUBTITLE_OUTLINE_STYLES}
                    modelValue={subtitleOutlineStyle(appearance.value)}
                    onUpdate:modelValue={changeOutlineStyle}
                  />
                ),
              }}
            </FieldRow>
          )}
          <FieldRow label="字体颜色" htmlFor={false}>
            {{
              default: () => (
                <SegmentedControl
                  size="sm"
                  aria-label="字体颜色"
                  class="w-44 shrink-0 grid-flow-row grid-cols-2"
                  options={SUBTITLE_TEXT_COLORS}
                  modelValue={(appearance.value.textColor ?? defaultAppearance.textColor).toLowerCase() as typeof SUBTITLE_TEXT_COLORS[number]['value']}
                  onUpdate:modelValue={changeTextColor}
                  v-slots={{
                    option: ({ option }) => (
                      <>
                        <span
                          aria-hidden="true"
                          class="size-2.5 shrink-0 rounded-full ring-1 ring-black/15 ring-inset"
                          style={{ backgroundColor: option.value }}
                        />
                        {option.label}
                      </>
                    ),
                  }}
                />
              ),
            }}
          </FieldRow>
          <SliderRow
            label="字体大小"
            ariaLabel="字幕字体大小"
            modelValue={appearance.value.size}
            min={80}
            max={140}
            step={10}
            formatValue={value => `${value}%`}
            style={{ '--ui-slider-label-width': '4.5rem', '--ui-slider-value-width': '3rem' }}
            onUpdate:modelValue={value => changeNumber('size', value)}
          />
          <SliderRow
            label="底部距离"
            ariaLabel="字幕底部距离"
            modelValue={appearance.value.position}
            min={16}
            max={68}
            step={4}
            formatValue={value => `${value} px`}
            style={{ '--ui-slider-label-width': '4.5rem', '--ui-slider-value-width': '3rem' }}
            onUpdate:modelValue={value => changeNumber('position', value)}
          />
        </FieldGroup>
      </div>
    )
  },
})
