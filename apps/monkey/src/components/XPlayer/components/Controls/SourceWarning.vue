<template>
  <PlayerControlSurface v-if="warning">
    <Button
      ref="anchor"
      variant="ghost"
      shape="circle"
      class="text-warning"
      aria-label="查看播放降级提示"
      title="播放已降级"
      :aria-expanded="open"
      @click="open = !open"
    >
      <Icon :name="I.TOAST_WARNING" :class="controlStyles.btn.icon" />
    </Button>
    <Popup
      v-model:open="open"
      :anchor="anchor"
      placement="bottom-end"
      class="rounded-xl"
      aria-label="播放降级提示"
    >
      <div class="w-64 max-w-[calc(100vw-2rem)] space-y-1.5 px-4 py-3">
        <p class="text-base-content text-sm leading-5 font-medium">
          {{ warning }}
        </p>
        <p class="text-base-content/65 text-xs leading-relaxed">
          已自动切换至 HLS 播放。此检测为实验性功能，可能存在误判。
        </p>
      </div>
    </Popup>
  </PlayerControlSurface>
</template>

<script setup lang="ts">
import { Button, Popup } from '@115master/ui'
import { shallowRef, watch } from 'vue'
import { controlStyles } from '@/components/XPlayer/styles/common'
import { I, Icon } from '@/icons'
import PlayerControlSurface from './PlayerControlSurface'

const props = defineProps<{ warning: string }>()
const open = shallowRef(false)
const anchor = shallowRef<HTMLElement>()
watch(() => props.warning, () => {
  open.value = false
})
</script>
