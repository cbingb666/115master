<template>
  <Button ref="anchor" size="xs" shape="square" variant="ghost" class="text-warning shrink-0" :aria-label="`查看 ${label} 不可用原因`" :aria-expanded="open" aria-haspopup="dialog" @click="open = !open">
    <Icon :name="I.TOAST_WARNING" size="xs" aria-hidden="true" />
  </Button>
  <Popup v-model:open="open" :anchor="anchor" placement="bottom-start" class="rounded-xl" :aria-label="`${label} 不可用原因`">
    <p class="text-base-content max-w-64 px-4 py-3 text-sm leading-5 [overflow-wrap:anywhere]">
      {{ message }}
    </p>
  </Popup>
</template>

<script setup lang="ts">
import { Button, Popup } from '@115master/ui'
import { shallowRef } from 'vue'
import { I, Icon } from '@/icons'

defineProps<{ label: string, message: string }>()
const anchor = shallowRef<HTMLElement>()
const open = shallowRef(false)
</script>
