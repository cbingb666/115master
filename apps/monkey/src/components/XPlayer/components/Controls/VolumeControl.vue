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
          class="swap swap-rotate"
          :class="{
            'swap-active': playerCore?.muted || playerCore?.isSuspended,
            'x-player-volume-resume': playerCore?.isSuspended,
          }"
          :aria-label="playerCore?.isSuspended ? '恢复音频' : muteTip"
          :title="playerCore?.isSuspended ? undefined : muteTip"
          :disabled="!playerCore?.canplay && !playerCore?.isSuspended"
          :aria-busy="restoring || undefined"
          @click="toggle"
        >
          <Icon class="swap-off" :class="controlStyles.btn.icon" :name="icon" />
          <Icon class="swap-on" :class="controlStyles.btn.icon" :name="icon" />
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
import { getVolumeIcon } from '@/components/XPlayer/utils/icon'
import { Icon } from '@/icons'
import ExpandableControlGroup from './ExpandableControlGroup'

const { playerCore, hud, shortcuts } = usePlayerContext()
const restoring = shallowRef(false)
const handleWheelWithThrottle = useThrottleFn(handleWheel, 60)

const icon = computed(() => getVolumeIcon(
  playerCore.value?.volume ?? 0,
  !!playerCore.value?.muted || !!playerCore.value?.isSuspended,
))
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
