<template>
  <div
    v-if="errors.length && !loading"
    :role="available ? 'status' : 'alert'"
    class="ui-surface-overlay rounded-xl p-4 text-sm"
  >
    <p class="font-medium">
      {{ available ? '已使用可用画质' : '无法加载视频' }}
    </p>
    <p class="mt-2">
      {{ errors.join('；') }}
    </p>
    <Button class="mt-3" size="sm" color="primary" variant="solid" @click="$emit('retry')">
      重新加载视频源
    </Button>
  </div>
</template>

<script setup lang="ts">
import { Button } from '@115master/ui'

defineProps<{ errors: string[], available: boolean, loading: boolean }>()
defineEmits<{ retry: [] }>()
</script>
