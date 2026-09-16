<template>
  <section v-if="desktop" v-show="open" class="ui-z-fab border-base-content/15 bg-base-100 fixed right-4 bottom-4 flex max-h-[calc(100dvh-2rem)] w-lg max-w-[calc(100vw-2rem)] flex-col overflow-hidden rounded-2xl border shadow-2xl" aria-label="上传任务中心">
    <header class="border-base-content/10 flex items-center justify-between gap-3 border-b px-4 py-3">
      <div>
        <h2 class="font-semibold">
          上传任务
        </h2><p class="text-base-content/60 text-xs">
          收起后继续上传 · 关闭网页会中断
        </p>
      </div>
      <Button size="sm" aria-label="收起上传任务" @click="emit('update:open', false)">
        收起
      </Button>
    </header>
    <div class="min-h-0 overflow-y-auto overscroll-contain p-4">
      <slot />
    </div>
  </section>
  <Dialog v-else-if="!desktop" :open="open" label="上传任务" size="lg" @update:open="emit('update:open', $event)">
    <p class="text-base-content/60 mb-3 text-xs">
      收起后继续上传 · 关闭网页会中断
    </p>
    <slot />
  </Dialog>
</template>

<script setup lang="ts">
import { Button, Dialog } from '@115master/ui'
import { useMediaQuery } from '@vueuse/core'

defineProps<{ open: boolean }>()
const emit = defineEmits<{ 'update:open': [open: boolean] }>()
const desktop = useMediaQuery('(min-width: 640px)')
</script>
