<template>
  <div
    :class="styles.root"
    :data-canplay="playerCore?.canplay"
  >
    {{ formatTime(playerCore?.currentTime) }} /
    {{ formatTime(playerCore?.duration) }}
  </div>
</template>

<script setup lang="ts">
import { usePlayerContext } from '@/components/XPlayer/hooks/usePlayerProvide'
import { formatTime } from '@/components/XPlayer/utils/time'
import { clsx } from '@/utils/clsx'

const { playerCore } = usePlayerContext()

const styles = clsx({
  root: [
    'flex flex-none items-center justify-center whitespace-nowrap select-none',
    'px-2',
    'h-11 w-44',
    'text-[17px]',
    'text-base-content',
    'tracking-tight',
    'font-medium',
    'app-font-time',
  ],
})
</script>
