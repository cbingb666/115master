<template>
  <PlayerControlSurface class="-mt-1 size-9 min-h-9! shrink-0">
    <Button
      variant="ghost"
      shape="circle"
      size="sm"
      class="size-9 min-h-9! min-w-9!"
      aria-label="返回"
      title="返回"
      @click="back"
    >
      <Icon :name="I.LEFT" size="md" aria-hidden="true" />
    </Button>
  </PlayerControlSurface>
</template>

<script setup lang="ts">
import { Button } from '@115master/ui'
import { inject } from 'vue'
import { useRouter } from 'vue-router'
import { driveHistoryKey } from '@/app/driveHistory'
import PlayerControlSurface from '@/components/XPlayer/components/Controls/PlayerControlSurface'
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
