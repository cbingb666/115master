<template>
  <PlayerControlSurface class="shrink-0">
    <Button
      variant="ghost"
      shape="circle"
      aria-label="返回"
      title="返回"
      @click="back"
    >
      <Icon :name="I.LEFT" :class="controlStyles.btn.icon" />
    </Button>
  </PlayerControlSurface>
</template>

<script setup lang="ts">
import { Button } from '@115master/ui'
import { inject } from 'vue'
import { useRouter } from 'vue-router'
import { driveHistoryKey } from '@/app/driveHistory'
import PlayerControlSurface from '@/components/XPlayer/components/Controls/PlayerControlSurface'
import { controlStyles } from '@/components/XPlayer/styles/common'
import { I, Icon } from '@/icons'

const props = defineProps<{ cid?: string }>()

const router = useRouter()
const history = inject(driveHistoryKey, undefined)

function back() {
  if (history?.back())
    return
  return router.replace({ name: 'drive', params: { cid: props.cid || '0' } })
}
</script>
