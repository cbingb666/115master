<template>
  <div
    ref="element"
    class="pointer-events-none absolute inset-0 m-auto flex size-20 items-center justify-center rounded-full bg-black/30 text-white drop-shadow-xs/60"
    :class="mode === 'ready' ? 'opacity-100' : 'opacity-0'"
    role="status"
    :aria-label="label"
    :aria-hidden="mode === 'hidden'"
  >
    <PlayIcon :paused="!pause" class="size-[61.8%]" />
  </div>
</template>

<script setup lang="ts">
import { usePreferredReducedMotion } from '@vueuse/core'
import { computed, onScopeDispose, shallowRef, watch } from 'vue'
import { usePlayerContext } from '@/components/XPlayer/hooks/usePlayerProvide'
import PlayIcon from '../PlayIcon.vue'

const { playerCore } = usePlayerContext()
const element = shallowRef<HTMLDivElement | null>(null)
const mode = shallowRef<'hidden' | 'ready' | 'feedback'>('hidden')
const pause = shallowRef(false)
const reduced = usePreferredReducedMotion()
const label = computed(() => mode.value === 'ready' ? '等待播放' : pause.value ? '已暂停' : '正在播放')
let animation: Animation | undefined

function cancel() {
  animation?.cancel()
  animation = undefined
}

watch(
  [playerCore, () => playerCore.value?.canplay, () => playerCore.value?.paused],
  ([core, canplay, paused], [previous, available]) => {
    cancel()
    if (!canplay) {
      mode.value = 'hidden'
      return
    }
    if (core !== previous || !available) {
      pause.value = false
      mode.value = paused ? 'ready' : 'hidden'
      return
    }
    if (!element.value)
      return

    // 中央反馈显示刚发生的动作，底栏图标显示下一步动作。
    pause.value = !!paused
    mode.value = 'feedback'
    const effect = element.value.animate(
      reduced.value === 'reduce'
        ? [{ opacity: 1 }, { opacity: 1 }]
        : [{ opacity: 1, transform: 'scale(1)' }, { opacity: 0, transform: 'scale(1.4)' }],
      {
        delay: 200,
        duration: 200,
        fill: 'backwards',
        easing: getComputedStyle(element.value).getPropertyValue('--ui-ease-exit').trim() || 'linear',
      },
    )
    animation = effect
    effect.onfinish = () => {
      if (animation !== effect)
        return
      animation = undefined
      mode.value = 'hidden'
    }
  },
  { immediate: true, flush: 'post' },
)

watch(reduced, () => {
  cancel()
  if (mode.value === 'feedback')
    mode.value = 'hidden'
})

onScopeDispose(cancel)
</script>
