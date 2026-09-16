<template>
  <PlayerControlSurface class="shrink-0">
    <Button
      variant="ghost"
      shape="circle"
      aria-label="返回"
      title="返回视频所在目录"
      @click="router.replace({ name: 'drive', params: { cid: cid || '0' } })"
    >
      <Icon :name="I.BACK_DIR" :class="controlStyles.btn.icon" />
    </Button>
  </PlayerControlSurface>
</template>

<script setup lang="ts">
import { Button } from '@115master/ui'
import { useRouter } from 'vue-router'
import PlayerControlSurface from '@/components/XPlayer/components/Controls/PlayerControlSurface'
import { controlStyles } from '@/components/XPlayer/styles/common'
import { I, Icon } from '@/icons'

defineProps<{ cid?: string }>()

const router = useRouter()
</script>
