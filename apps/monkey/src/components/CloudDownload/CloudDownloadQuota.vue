<template>
  <div class="text-base-content/60 me-auto flex min-w-0 basis-full flex-wrap items-center gap-x-2 gap-y-1 text-xs sm:basis-auto sm:text-sm max-sm:[&~.ui-button]:basis-0">
    <span>本月配额：剩 {{ surplus ?? '—' }} / 总 {{ count ?? '—' }} 个</span>
    <a class="link link-primary" href="https://vip.115.com/?c=601" target="_blank">购买配额</a>
  </div>
</template>

<script setup lang="ts">
defineProps<{ surplus?: number, count?: number }>()
</script>
