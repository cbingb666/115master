<template>
  <Button
    variant="ghost"
    shape="circle"
    :disabled="!playerCore?.canplay"
    :title="playTip"
    @click="playerCore?.togglePlay"
  >
    <PlayIcon :paused="playerCore?.paused ?? true" :class="controlStyles.btn.icon" />
  </Button>
</template>

<script setup lang="ts">
import { Button } from '@115master/ui'
import { computed } from 'vue'
import { usePlayerContext } from '@/components/XPlayer/hooks/usePlayerProvide'
import { controlStyles } from '@/components/XPlayer/styles/common'
import PlayIcon from '../PlayIcon.vue'

const NAME = '播放/暂停'

const { playerCore, shortcuts } = usePlayerContext()

const playTip = computed(() => {
  const tip = shortcuts.getShortcutsTip('togglePlay')
  return `${NAME}${tip}`
})
</script>
