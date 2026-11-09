<template>
  <div role="group" aria-label="时间与显示" class="space-y-7 py-2">
    <SubtitleAdjustmentSection title="时间偏移" reset-label="恢复同步" :reset-disabled="!subtitles.current.value || subtitles.delay.value === 0" @reset="resetDelay">
      <template v-if="subtitles.current.value">
        <div class="flex items-start gap-3 py-3">
          <label :for="`${id}-delay`" class="subtitle-appearance-label w-18 shrink-0 py-2">字幕时间</label>
          <div class="min-w-0 flex-1 space-y-2">
            <div class="flex items-center rounded-lg bg-[var(--ui-field-surface)] p-1">
              <Button size="sm" variant="ghost" class="h-7 min-h-0 shrink-0 rounded-md" aria-label="提前 0.5 秒" :disabled="subtitles.delay.value <= -10" @click="subtitles.adjustDelay(-0.5)">
                <span aria-hidden="true">−</span>
              </Button>
              <Input
                :id="`${id}-delay`" ref="delayField" v-model="delayInput" type="number" size="sm" variant="plain" min="-10" max="10" step="0.5"
                class="subtitle-delay-input h-7 min-w-0 flex-1 justify-center gap-1 text-center tabular-nums" aria-label="时间偏移（秒）" :aria-describedby="`${id}-delay-help`"
                @change="applyDelay" @keydown.enter.prevent="applyDelay"
              >
                <template #suffix>
                  <span aria-hidden="true" class="ui-text-muted text-xs">秒</span>
                </template>
              </Input>
              <Button size="sm" variant="ghost" class="h-7 min-h-0 shrink-0 rounded-md" aria-label="延后 0.5 秒" :disabled="subtitles.delay.value >= 10" @click="subtitles.adjustDelay(0.5)">
                <span aria-hidden="true">＋</span>
              </Button>
            </div>
            <p :id="`${id}-delay-help`" class="ui-text-muted text-xs leading-5">
              仅修改使用中的字幕
            </p>
            <output aria-label="字幕时间" class="sr-only" aria-live="polite">{{ delayLabel }}</output>
            <p v-if="Math.abs(subtitles.delay.value) === 10" role="status" class="ui-text-muted text-xs">
              {{ subtitles.delay.value > 0 ? '已达到延后上限（10 秒）。' : '已达到提前上限（10 秒）。' }}
            </p>
          </div>
        </div>
      </template>
      <p v-else class="ui-text-muted py-3 text-center text-xs">
        请先选择字幕
      </p>
    </SubtitleAdjustmentSection>
    <SubtitleAdjustmentSection title="字幕外观" reset-label="恢复显示默认设置" :reset-disabled="appearanceIsDefault" @reset="resetAppearance">
      <div class="flex items-center gap-3 py-3">
        <div class="min-w-0 flex-1 space-y-1">
          <label :for="`${id}-unified`" class="subtitle-appearance-label cursor-pointer">统一样式</label>
          <p :id="`${id}-unified-help`" class="ui-text-muted text-xs leading-5">
            {{ (appearance.unifiedStyle ?? defaultAppearance.unifiedStyle) ? '所有字幕使用下方设置，不保留原始排版和特效。' : '开启后，为所有字幕应用统一的外观设置。' }}
          </p>
        </div>
        <input
          :id="`${id}-unified`" ref="unifiedSwitch" type="checkbox" role="switch" class="toggle toggle-sm toggle-primary shrink-0"
          :aria-describedby="`${id}-unified-help`" :checked="(appearance.unifiedStyle ?? defaultAppearance.unifiedStyle)" @change="changeUnifiedStyle"
        >
      </div>
      <div class="py-3">
        <div class="subtitle-appearance-preview relative h-28 overflow-hidden rounded-lg" aria-label="字幕效果预览">
          <SubtitleText text="这是一段字幕预览" :appearance="appearance" class="absolute left-1/2 w-max max-w-[calc(100%-1rem)] -translate-x-1/2 rounded px-2 py-1 text-center text-white" :style="{ fontSize: `${16 * appearance.size / 100}px`, bottom: `${appearance.position}px` }" />
        </div>
      </div>
      <div class="flex min-h-13 items-center justify-between gap-4 py-2.5">
        <label :for="`${id}-background`" class="subtitle-appearance-label cursor-pointer">背景</label>
        <input :id="`${id}-background`" type="checkbox" role="switch" class="toggle toggle-sm toggle-primary shrink-0" :checked="subtitleBackgroundEnabled(appearance)" @change="changeEffect('backgroundEnabled', $event)">
      </div>
      <template v-if="subtitleBackgroundEnabled(appearance)">
        <div class="grid min-h-13 grid-cols-[4.5rem_minmax(0,1fr)_3rem] items-center gap-3 py-2.5">
          <label :for="`${id}-background-color`" class="subtitle-appearance-label">背景颜色</label>
          <input :id="`${id}-background-color`" type="color" class="col-span-2 h-9 w-16 cursor-pointer justify-self-end rounded-md bg-[var(--ui-field-surface)] p-1" :value="appearance.backgroundColor ?? defaultAppearance.backgroundColor" @input="changeColor('backgroundColor', $event)">
        </div>
        <div class="grid min-h-13 grid-cols-[6rem_minmax(0,1fr)_3rem] items-center gap-3 py-2.5">
          <label :for="`${id}-opacity`" class="subtitle-appearance-label">背景不透明度</label>
          <input :id="`${id}-opacity`" type="range" min="0" max="100" step="5" aria-label="背景不透明度" class="range range-xs range-primary w-full" :value="backgroundOpacity" @input="changeOpacity">
          <output class="ui-text-muted text-right text-xs tabular-nums">{{ backgroundOpacity }}%</output>
        </div>
      </template>
      <div class="flex min-h-13 items-center justify-between gap-4 py-2.5">
        <label :for="`${id}-outline`" class="subtitle-appearance-label cursor-pointer">描边</label>
        <input :id="`${id}-outline`" type="checkbox" role="switch" class="toggle toggle-sm toggle-primary shrink-0" :checked="subtitleOutlineEnabled(appearance)" @change="changeEffect('outlineEnabled', $event)">
      </div>
      <fieldset v-if="subtitleOutlineEnabled(appearance)" class="flex items-start gap-3 py-3">
        <legend class="sr-only">
          描边风格
        </legend>
        <span aria-hidden="true" class="subtitle-appearance-label w-18 shrink-0 pt-2">描边风格</span>
        <div class="grid flex-1 grid-cols-2 rounded-lg bg-[var(--ui-field-surface)] p-1">
          <label v-for="option in SUBTITLE_OUTLINE_STYLES" :key="option.value" class="relative cursor-pointer">
            <input type="radio" :name="`${id}-outline-style`" class="peer absolute inset-0 size-full cursor-pointer opacity-0" :aria-label="option.label" :checked="subtitleOutlineStyle(appearance) === option.value" @change="changeOutlineStyle(option.value)">
            <span class="subtitle-appearance-option peer-focus-visible:outline-primary block rounded-md px-2 py-1 text-center text-sm peer-checked:font-medium peer-focus-visible:outline-2 peer-focus-visible:-outline-offset-2">{{ option.label }}</span>
          </label>
        </div>
      </fieldset>
      <fieldset class="flex items-start gap-3 py-3">
        <legend class="sr-only">
          字体颜色
        </legend>
        <span aria-hidden="true" class="subtitle-appearance-label w-18 shrink-0 pt-2">字体颜色</span>
        <div class="grid flex-1 grid-cols-2 rounded-lg bg-[var(--ui-field-surface)] p-1">
          <label v-for="option in SUBTITLE_TEXT_COLORS" :key="option.value" class="relative cursor-pointer">
            <input type="radio" :name="`${id}-text-color`" class="peer absolute inset-0 size-full cursor-pointer opacity-0" :aria-label="option.label" :checked="(appearance.textColor ?? defaultAppearance.textColor).toLowerCase() === option.value" @change="changeTextColor(option.value)">
            <span class="subtitle-appearance-option peer-focus-visible:outline-primary flex items-center justify-center gap-1.5 rounded-md px-2 py-1 text-center text-sm peer-checked:font-medium peer-focus-visible:outline-2 peer-focus-visible:-outline-offset-2">
              <span aria-hidden="true" class="size-2.5 shrink-0 rounded-full ring-1 ring-black/15 ring-inset" :style="{ backgroundColor: option.value }" />
              {{ option.label }}
            </span>
          </label>
        </div>
      </fieldset>
      <div class="grid min-h-13 grid-cols-[4.5rem_minmax(0,1fr)_3rem] items-center gap-3 py-2.5">
        <label :for="`${id}-size`" class="subtitle-appearance-label">字体大小</label>
        <input :id="`${id}-size`" type="range" min="80" max="140" step="10" aria-label="字幕字体大小" class="range range-xs range-primary w-full" :value="appearance.size" @input="changeNumber('size', $event)">
        <output class="ui-text-muted text-right text-xs tabular-nums">{{ appearance.size }}%</output>
      </div>
      <div class="grid min-h-13 grid-cols-[4.5rem_minmax(0,1fr)_3rem] items-center gap-3 py-2.5">
        <label :for="`${id}-position`" class="subtitle-appearance-label">底部距离</label>
        <input :id="`${id}-position`" type="range" min="16" max="68" step="4" aria-label="字幕底部距离" class="range range-xs range-primary w-full" :value="appearance.position" @input="changeNumber('position', $event)">
        <output class="ui-text-muted text-right text-xs tabular-nums">{{ appearance.position }} px</output>
      </div>
    </SubtitleAdjustmentSection>
  </div>
</template>

<script setup lang="ts">
import type { InputHandle } from '@115master/ui'
import type { SubtitleAppearance } from '@/components/XPlayer/types'
import { Button, Input } from '@115master/ui'
import { computed, ref, useId, useTemplateRef, watch } from 'vue'
import { usePlayerContext } from '@/components/XPlayer/hooks/usePlayerProvide'
import { DEFAULT_SUBTITLE_APPEARANCE, SUBTITLE_OUTLINE_STYLES, SUBTITLE_TEXT_COLORS, subtitleBackgroundEnabled, subtitleOutlineEnabled, subtitleOutlineStyle } from '@/components/XPlayer/subtitleAppearance'
import SubtitleText from '../Subtitle/SubtitleText.vue'
import SubtitleAdjustmentSection from './SubtitleAdjustmentSection.vue'

const ctx = usePlayerContext()
const { subtitles } = ctx
const id = useId()
const delayField = useTemplateRef<InputHandle>('delayField')
const unifiedSwitch = useTemplateRef<HTMLInputElement>('unifiedSwitch')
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

function changeUnifiedStyle(event: Event) {
  ctx.rootEmit('update:subtitleAppearance', { ...appearance.value, unifiedStyle: (event.target as HTMLInputElement).checked })
}

function changeNumber(key: 'size' | 'position', event: Event) {
  const value = Number((event.target as HTMLInputElement).value)
  if (!Number.isFinite(value))
    return
  const [min, max] = key === 'size' ? [80, 140] : [16, 68]
  ctx.rootEmit('update:subtitleAppearance', { ...appearance.value, [key]: Math.min(max, Math.max(min, value)) })
}

function changeOpacity(event: Event) {
  const value = Number((event.target as HTMLInputElement).value)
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

function changeEffect(key: 'backgroundEnabled' | 'outlineEnabled', event: Event) {
  ctx.rootEmit('update:subtitleAppearance', {
    ...appearance.value,
    backgroundEnabled: subtitleBackgroundEnabled(appearance.value),
    outlineEnabled: subtitleOutlineEnabled(appearance.value),
    outlineStyle: subtitleOutlineStyle(appearance.value),
    [key]: (event.target as HTMLInputElement).checked,
  })
}
function changeOutlineStyle(outlineStyle: NonNullable<SubtitleAppearance['outlineStyle']>) {
  ctx.rootEmit('update:subtitleAppearance', { ...appearance.value, outlineStyle })
}
</script>

<style scoped>
.subtitle-delay-input :deep(input) {
  appearance: textfield;
  field-sizing: content;
  flex: none;
  width: auto;
  min-width: 1ch;
  max-width: calc(100% - 1rem);
}

.subtitle-delay-input :deep(input::-webkit-inner-spin-button),
.subtitle-delay-input :deep(input::-webkit-outer-spin-button) {
  appearance: none;
  margin: 0;
}

.subtitle-appearance-label {
  font-family: inherit;
  font-size: var(--text-sm, 0.875rem);
  font-weight: 400;
  line-height: var(--text-sm--line-height, 1.42857);
}

input:checked + .subtitle-appearance-option {
  background-color: color-mix(in oklab, var(--ui-field-surface), currentColor 14%);
}

@media (hover: hover) {
  input:hover + .subtitle-appearance-option {
    background-color: color-mix(in oklab, var(--ui-field-surface), currentColor 10%);
  }

  input:checked:hover + .subtitle-appearance-option {
    background-color: color-mix(in oklab, var(--ui-field-surface), currentColor 20%);
  }
}

.subtitle-appearance-preview {
  background-color: #d4d4d8;
  background-image: conic-gradient(#71717a 25%, transparent 0 50%, #71717a 0 75%, transparent 0);
  background-size: 24px 24px;
}
</style>
