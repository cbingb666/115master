<template>
  <div role="group" aria-label="时间与显示" class="space-y-6 py-2">
    <SubtitleAdjustmentSection title="时间偏移" reset-label="恢复同步" :reset-disabled="!subtitles.current.value || subtitles.delay.value === 0" @reset="resetDelay">
      <template v-if="subtitles.current.value">
        <div class="flex items-center justify-center gap-3">
          <Button size="md" shape="square" variant="ghost" class="shrink-0 rounded-lg" aria-label="提前 0.5 秒" title="提前 0.5 秒" :disabled="subtitles.delay.value <= -10" @click="subtitles.adjustDelay(-0.5)">
            <Icon :name="I.LEFT" size="md" aria-hidden="true" />
          </Button>
          <Input
            :id="`${id}-delay`" ref="delayField" v-model="delayInput" type="number" size="md" min="-10" max="10" step="0.5"
            class="app-field-soft w-28 shrink-0 text-center tabular-nums" aria-label="时间偏移（秒）"
            @change="applyDelay" @keydown.enter.prevent="applyDelay"
          >
            <template #suffix>
              <span aria-hidden="true" class="ui-text-muted text-xs">秒</span>
            </template>
          </Input>
          <Button size="md" shape="square" variant="ghost" class="shrink-0 rounded-lg" aria-label="延后 0.5 秒" title="延后 0.5 秒" :disabled="subtitles.delay.value >= 10" @click="subtitles.adjustDelay(0.5)">
            <Icon :name="I.RIGHT" size="md" aria-hidden="true" />
          </Button>
        </div>
        <output aria-label="字幕时间" class="sr-only">{{ delayLabel }}</output>
        <p v-if="Math.abs(subtitles.delay.value) === 10" role="status" class="ui-text-muted text-xs">
          {{ subtitles.delay.value > 0 ? '已达到延后上限（10 秒）。' : '已达到提前上限（10 秒）。' }}
        </p>
      </template>
      <div v-else class="flex items-center justify-between gap-3 rounded-lg bg-[var(--ui-field-surface)] p-3">
        <p class="ui-text-muted text-xs">
          选择字幕后即可调整时间。
        </p>
        <Button size="xs" variant="ghost" class="shrink-0" @click="$emit('select')">
          {{ subtitles.hasSubtitles.value ? '选择字幕' : '添加字幕' }}
        </Button>
      </div>
    </SubtitleAdjustmentSection>
    <SubtitleAdjustmentSection title="字幕外观" reset-label="恢复显示默认设置" :reset-disabled="appearanceIsDefault" @reset="resetAppearance">
      <div class="bg-neutral relative h-28 overflow-hidden rounded-lg" aria-label="字幕效果预览">
        <span class="absolute left-1/2 w-max max-w-[calc(100%-1rem)] -translate-x-1/2 rounded px-2 py-1 text-center text-white" :class="{ '[text-shadow:0_1px_2px_black,1px_0_2px_black,-1px_0_2px_black,0_-1px_2px_black]': appearance.style === 'outline' }" :style="{ fontSize: `${16 * appearance.size / 100}px`, bottom: `${appearance.position}px`, backgroundColor: appearance.style === 'background' ? subtitleBackgroundColor(appearance.backgroundTransparency) : 'transparent' }">这是一段字幕预览</span>
      </div>
      <div class="grid grid-cols-[4.5rem_minmax(0,1fr)_3rem] items-center gap-x-3 gap-y-5">
        <label :for="`${id}-size`" class="text-sm">字号</label>
        <input :id="`${id}-size`" ref="sizeSlider" type="range" min="80" max="140" step="10" aria-label="字幕字号" class="range range-xs range-primary w-full" :value="appearance.size" @input="changeNumber('size', $event)">
        <output class="ui-text-muted text-right text-xs tabular-nums">{{ appearance.size }}%</output>
        <label :for="`${id}-position`" class="text-sm">底部距离</label>
        <input :id="`${id}-position`" type="range" min="16" max="68" step="4" aria-label="字幕底部距离" class="range range-xs range-primary w-full" :value="appearance.position" @input="changeNumber('position', $event)">
        <output class="ui-text-muted text-right text-xs tabular-nums">{{ appearance.position }} px</output>
      </div>
      <fieldset class="flex items-center gap-3">
        <legend class="sr-only">
          文字样式
        </legend>
        <span aria-hidden="true" class="w-18 shrink-0 text-sm">文字样式</span>
        <div class="grid flex-1 grid-cols-2 rounded-lg bg-[var(--ui-field-surface)] p-1">
          <label v-for="option in styleOptions" :key="option.value" class="relative cursor-pointer">
            <input type="radio" :name="`${id}-style`" class="peer absolute inset-0 size-full cursor-pointer opacity-0" :aria-label="option.label" :checked="appearance.style === option.value" @change="changeStyle(option.value)">
            <span class="peer-focus-visible:outline-primary block rounded-md px-2 py-1 text-center text-sm peer-checked:bg-[var(--ui-surface-bg)] peer-checked:font-medium peer-focus-visible:outline-2 peer-focus-visible:-outline-offset-2">{{ option.label }}</span>
          </label>
        </div>
      </fieldset>
      <div v-if="appearance.style === 'background'" class="grid grid-cols-[4.5rem_minmax(0,1fr)_3rem] items-center gap-x-3">
        <label :for="`${id}-transparency`" class="text-sm">透明度</label>
        <input :id="`${id}-transparency`" type="range" min="0" max="100" step="5" aria-label="字幕底色透明度" class="range range-xs range-primary w-full" :value="appearance.backgroundTransparency ?? 0" @input="changeNumber('backgroundTransparency', $event)">
        <output class="ui-text-muted text-right text-xs tabular-nums">{{ appearance.backgroundTransparency ?? 0 }}%</output>
      </div>
      <p class="ui-text-muted text-xs leading-5">
        {{ isAss ? '当前 ASS 字幕使用文件自带的字体和排版。外观设置用于所有视频的 SRT、VTT 字幕。' : '外观设置用于所有视频的 SRT、VTT 字幕。' }}
      </p>
    </SubtitleAdjustmentSection>
  </div>
</template>

<script setup lang="ts">
import type { InputHandle } from '@115master/ui'
import type { SubtitleAppearance } from '@/components/XPlayer/types'
import { Button, Input } from '@115master/ui'
import { computed, ref, useId, useTemplateRef, watch } from 'vue'
import { usePlayerContext } from '@/components/XPlayer/hooks/usePlayerProvide'
import { DEFAULT_SUBTITLE_APPEARANCE, subtitleBackgroundColor } from '@/components/XPlayer/subtitleAppearance'
import { I, Icon } from '@/icons'
import SubtitleAdjustmentSection from './SubtitleAdjustmentSection.vue'

defineEmits<{ select: [] }>()

const styleOptions = [{ value: 'background', label: '底色' }, { value: 'outline', label: '描边' }] as const
const ctx = usePlayerContext()
const { subtitles } = ctx
const id = useId()
const delayField = useTemplateRef<InputHandle>('delayField')
const sizeSlider = useTemplateRef<HTMLInputElement>('sizeSlider')
const defaultAppearance = DEFAULT_SUBTITLE_APPEARANCE
const appearance = computed(() => ctx.rootProps.subtitleAppearance ?? defaultAppearance)
const appearanceIsDefault = computed(() => appearance.value.size === defaultAppearance.size
  && appearance.value.position === defaultAppearance.position && appearance.value.style === defaultAppearance.style
  && (appearance.value.backgroundTransparency ?? 0) === defaultAppearance.backgroundTransparency)
const delayInput = ref<string | number>(String(subtitles.delay.value))
watch(subtitles.delay, value => delayInput.value = String(value))
const isAss = computed(() => subtitles.current.value?.format.toLowerCase() === 'ass')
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
  sizeSlider.value?.focus({ preventScroll: true })
}

function changeNumber(key: 'size' | 'position' | 'backgroundTransparency', event: Event) {
  const value = Number((event.target as HTMLInputElement).value)
  if (!Number.isFinite(value))
    return
  const [min, max] = key === 'size' ? [80, 140] : key === 'position' ? [16, 68] : [0, 100]
  ctx.rootEmit('update:subtitleAppearance', { ...appearance.value, [key]: Math.min(max, Math.max(min, value)) })
}

function changeStyle(style: SubtitleAppearance['style']) {
  ctx.rootEmit('update:subtitleAppearance', { ...appearance.value, style })
}
</script>
