<template>
  <PlayerControlSurface>
    <Button
      variant="ghost"
      shape="circle"
      aria-label="磁力下载"
      title="磁力下载"
      :disabled="!cid || path[path.length - 1]?.cid !== cid"
      @click="download"
    >
      <Icon :name="I.ADD_LINK" :class="controlStyles.btn.icon" />
    </Button>
  </PlayerControlSurface>
</template>

<script setup lang="ts">
import type { Share } from '@115master/drive115'
import { Button } from '@115master/ui'
import PlayerControlSurface from '@/components/XPlayer/components/Controls/PlayerControlSurface'
import { controlStyles } from '@/components/XPlayer/styles/common'
import { useCloudDownloadAction } from '@/hooks/useDriveAction/useCloudDownloadAction'
import { useLockFn } from '@/hooks/useLockFn'
import { I, Icon } from '@/icons'

const props = defineProps<{
  cid?: string
  path: Share.Entity.PathItem[]
}>()

const action = useCloudDownloadAction()

const download = useLockFn(async () => {
  if (!props.cid || props.path[props.path.length - 1]?.cid !== props.cid)
    return
  await action.cloudDownload(props.cid, props.path)
})
</script>
