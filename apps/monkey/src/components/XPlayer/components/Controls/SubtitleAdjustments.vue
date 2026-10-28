<template>
  <div role="group" aria-label="时间与显示" class="space-y-5 py-1">
    <section class="space-y-2">
      <div class="flex items-center justify-between gap-2">
        <h3 class="text-sm font-medium">
          字幕时间
        </h3>
        <output aria-label="字幕时间" class="ui-text-muted text-xs tabular-nums">{{ delayLabel }}</output>
      </div>
      <p class="ui-text-muted text-xs break-words">
        {{ subtitles.current.value?.label ?? '请先选择字幕，再调整时间。' }}
      </p>
      <div class="space-y-2">
        <label :for="`${id}-delay`" class="text-sm">时间偏移（秒）</label>
        <Input
          :id="`${id}-delay`" v-model="delayInput" type="number" size="sm" min="-10" max="10" step="0.5"
          :disabled="!subtitles.current.value" :aria-describedby="`${id}-delay-help`"
          @change="applyDelay" @keydown.enter.prevent="applyDelay"
        />
        <p :id="`${id}-delay-help`" class="ui-text-muted text-xs">
          负数提前，正数延后；范围 -10～10 秒，步长 0.5 秒。按 Enter 或移出输入框应用。
        </p>
        <p v-if="Math.abs(subtitles.delay.value) === 10" role="status" class="ui-text-muted text-xs">
          {{ subtitles.delay.value > 0 ? '已达到延后上限（10 秒）。' : '已达到提前上限（10 秒）。' }}
        </p>
      </div>
      <div class="flex gap-2">
        <Button size="sm" variant="soft" class="flex-1" :disabled="!subtitles.current.value || subtitles.delay.value <= -10" @click="subtitles.adjustDelay(-0.5)">
          提前 0.5 秒
        </Button>
        <Button size="sm" variant="soft" class="flex-1" :disabled="!subtitles.current.value || subtitles.delay.value >= 10" @click="subtitles.adjustDelay(0.5)">
          延后 0.5 秒
        </Button>
      </div>
      <div class="flex items-center justify-between gap-2">
        <p class="ui-text-muted text-xs">
          字幕出现太早？试试「延后」。
        </p>
        <Button size="xs" variant="ghost" :disabled="!subtitles.delay.value" @click="subtitles.resetDelay">
          恢复同步
        </Button>
      </div>
    </section>
    <section class="space-y-4 border-t border-[var(--ui-surface-border)] pt-4">
      <div class="flex items-center justify-between gap-2">
        <h3 class="text-sm font-medium">
          字幕显示
        </h3>
        <Button size="xs" variant="ghost" aria-label="恢复显示默认设置" :disabled="appearanceIsDefault" @click="resetAppearance">
          恢复默认
        </Button>
      </div>
      <p v-if="isAss" class="ui-text-muted text-xs">
        这份 ASS 字幕使用文件自带的字体和排版，以下显示设置用于 SRT 和 VTT 字幕。
      </p>
      <div class="space-y-2">
        <div class="flex items-center justify-between gap-2">
          <label :for="`${id}-size`" class="text-sm font-medium">字号</label>
          <output class="ui-text-muted text-xs tabular-nums">{{ appearance.size === 100 ? '标准' : `${appearance.size}%` }}</output>
        </div>
        <input :id="`${id}-size`" type="range" min="80" max="140" step="10" aria-label="字幕字号" class="range range-xs range-primary w-full" :value="appearance.size" @input="changeNumber('size', $event)">
      </div>
      <div class="space-y-2">
        <div class="flex items-center justify-between gap-2">
          <label :for="`${id}-position`" class="text-sm font-medium">底部距离</label>
          <output class="ui-text-muted text-xs tabular-nums">{{ appearance.position }} px</output>
        </div>
        <input :id="`${id}-position`" type="range" min="16" max="68" step="4" aria-label="字幕底部距离" class="range range-xs range-primary w-full" :value="appearance.position" @input="changeNumber('position', $event)">
      </div>
      <fieldset class="space-y-2">
        <legend class="mb-2 text-sm font-medium">
          文字样式
        </legend>
        <div class="flex gap-5 text-sm">
          <label class="flex cursor-pointer items-center gap-2"><input type="radio" :name="`${id}-style`" class="radio radio-xs radio-primary" :checked="appearance.style === 'background'" @change="changeStyle('background')">深色底</label>
          <label class="flex cursor-pointer items-center gap-2"><input type="radio" :name="`${id}-style`" class="radio radio-xs radio-primary" :checked="appearance.style === 'outline'" @change="changeStyle('outline')">描边</label>
        </div>
      </fieldset>
      <div class="bg-neutral border-neutral-content/30 relative h-36 overflow-hidden rounded-lg border-b-2" aria-label="字幕效果预览">
        <span class="absolute left-1/2 w-max max-w-[calc(100%-1rem)] -translate-x-1/2 rounded px-2 py-1 text-center text-white" :class="appearance.style === 'background' ? 'bg-black' : '[text-shadow:0_1px_2px_black,1px_0_2px_black,-1px_0_2px_black,0_-1px_2px_black]'" :style="{ fontSize: `${16 * appearance.size / 100}px`, bottom: `${appearance.position}px` }">这是一段字幕预览</span>
        <span class="text-neutral-content absolute right-2 bottom-0 text-xs">视频底边</span>
      </div>
      <p class="ui-text-muted text-xs">
        时间调整只影响这份字幕；显示样式用于所有视频。
      </p>
    </section>
  </div>
</template>

<script setup lang="ts">
import type { SubtitleAppearance } from '@/components/XPlayer/types'
import { Button, Input } from '@115master/ui'
import { computed, ref, useId, watch } from 'vue'
import { usePlayerContext } from '@/components/XPlayer/hooks/usePlayerProvide'

const ctx = usePlayerContext()
const { subtitles } = ctx
const id = useId()
const defaultAppearance: SubtitleAppearance = { size: 100, position: 24, style: 'background' }
const appearance = computed(() => ctx.rootProps.subtitleAppearance ?? defaultAppearance)
const appearanceIsDefault = computed(() => appearance.value.size === defaultAppearance.size
  && appearance.value.position === defaultAppearance.position && appearance.value.style === defaultAppearance.style)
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

function resetAppearance() {
  ctx.rootEmit('update:subtitleAppearance', { ...defaultAppearance })
}

function changeNumber(key: 'size' | 'position', event: Event) {
  const value = Number((event.target as HTMLInputElement).value)
  if (!Number.isFinite(value))
    return
  const [min, max] = key === 'size' ? [80, 140] : [16, 68]
  ctx.rootEmit('update:subtitleAppearance', { ...appearance.value, [key]: Math.min(max, Math.max(min, value)) })
}

function changeStyle(style: SubtitleAppearance['style']) {
  ctx.rootEmit('update:subtitleAppearance', { ...appearance.value, style })
}
</script>
