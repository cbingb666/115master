<template>
  <ExpandableControlGroup
    label="音量控制"
    :expandable="!!playerCore?.canplay && !playerCore?.isSuspended && !restoring"
    @wheel.prevent="handleWheelWithThrottle"
  >
    <template #default>
      <Tooltip :content="playerCore?.isSuspended ? recoveryTip : ''" placement="top">
        <Button
          variant="ghost"
          shape="circle"
          :class="{
            'x-player-volume-resume': playerCore?.isSuspended,
          }"
          :aria-label="playerCore?.isSuspended ? '恢复音频' : muteTip"
          :title="playerCore?.isSuspended ? undefined : muteTip"
          :disabled="!playerCore?.canplay && !playerCore?.isSuspended"
          :aria-busy="restoring || undefined"
          @click="toggle"
        >
          <VolumeIcon
            :class="controlStyles.btn.icon"
            :volume="playerCore?.volume ?? 0"
            :muted="!!playerCore?.muted || !!playerCore?.isSuspended"
          />
        </Button>
      </Tooltip>
    </template>

    <template #expanded>
      <div v-if="!playerCore?.isSuspended" class="flex justify-center py-3">
        <input
          type="range"
          aria-label="音量"
          aria-orientation="vertical"
          class="range range-vertical range-xs range-primary h-28"
          min="0"
          max="100"
          :value="playerCore?.volume ?? 0"
          :disabled="!playerCore?.canplay || restoring"
          @input="handleVolumeChange"
        >
      </div>
    </template>
  </ExpandableControlGroup>
</template>

<script setup lang="ts">
import { Button, Tooltip } from '@115master/ui'
import { useThrottleFn } from '@vueuse/core'
import { computed, shallowRef } from 'vue'
import { usePlayerContext } from '@/components/XPlayer/hooks/usePlayerProvide'
import { controlStyles } from '@/components/XPlayer/styles/common'
import ExpandableControlGroup from './ExpandableControlGroup'
import VolumeIcon from './VolumeIcon.vue'

const { playerCore, hud, shortcuts } = usePlayerContext()
const restoring = shallowRef(false)
const handleWheelWithThrottle = useThrottleFn(handleWheel, 60)

const muteKey = computed(() => shortcuts.getShortcutsTip('toggleMute'))
const muteTip = computed(() => `静音${muteKey.value}`)
const recoveryTip = computed(() => `恢复音频${muteKey.value ? ` · ${muteKey.value}` : ''}`)

/** 浏览器挂起音频时，同一个按钮先恢复音频，恢复后再执行静音切换。 */
async function toggle() {
  const core = playerCore.value
  if (!core || restoring.value)
    return
  if (!core.isSuspended) {
    core.toggleMute()
    return
  }
  restoring.value = true
  try {
    await core.resumeSuspended()
    if (playerCore.value === core)
      hud?.showResumeSuspended()
  }
  finally {
    restoring.value = false
  }
}

function handleVolumeChange(event: Event) {
  const value = Number((event.target as HTMLInputElement).value)
  playerCore.value?.setVolume(value)
}

function handleWheel(event: WheelEvent) {
  if (!playerCore.value?.canplay || playerCore.value?.isSuspended)
    return
  const delta = event.deltaY > 0 ? 5 : -5
  const currentVolume = playerCore.value.volume ?? 0
  const newVolume = Math.min(Math.max(0, currentVolume + delta), 100)
  playerCore.value.setVolume(newVolume)
}
</script>
