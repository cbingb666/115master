<template>
  <Drawer v-if="desktop" :open="open" label="上传任务中心" placement="end" size="md" @update:open="emit('update:open', $event)">
    <NavigationStack title="上传任务" page-key="uploads" close-label="收起上传任务" fill immersive style="--upload-panel-gutter: 1.25rem" @dismiss="emit('update:open', false)">
      <slot />
    </NavigationStack>
  </Drawer>
  <Dialog v-else :open="open" label="上传任务" size="lg" :inset="false" @update:open="emit('update:open', $event)">
    <NavigationStack title="上传任务" page-key="uploads" close-label="收起上传任务" fill immersive class="h-144 max-h-[calc(100dvh-1rem)]" style="--upload-panel-gutter: 1.25rem" @dismiss="emit('update:open', false)">
      <slot />
    </NavigationStack>
  </Dialog>
</template>

<script setup lang="ts">
import { Dialog, Drawer, NavigationStack } from '@115master/ui'
import { useMediaQuery } from '@vueuse/core'

defineProps<{ open: boolean }>()
const emit = defineEmits<{ 'update:open': [open: boolean] }>()
const desktop = useMediaQuery('(min-width: 640px)')
</script>
