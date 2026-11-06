<template>
  <Button
    ref="anchor"
    size="sm"
    shape="square"
    variant="ghost"
    class="text-warning"
    aria-label="查看字幕来源提示"
    :aria-expanded="open"
    aria-haspopup="dialog"
    @click="open = !open"
  >
    <Icon :name="I.TOAST_WARNING" size="sm" aria-hidden="true" />
  </Button>
  <Popup v-model:open="open" :anchor="anchor" placement="bottom-end" class="rounded-xl" aria-label="字幕来源提示">
    <p class="text-base-content max-w-64 px-4 py-3 text-sm leading-5 [overflow-wrap:anywhere]">
      来源 {{ sources.join('、') }} 暂时不可用
    </p>
  </Popup>
</template>

<script setup lang="ts">
import { Button, Popup } from '@115master/ui'
import { shallowRef } from 'vue'
import { I, Icon } from '@/icons'

defineProps<{ sources: string[] }>()
const anchor = shallowRef<HTMLElement>()
const open = shallowRef(false)
</script>
