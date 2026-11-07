<template>
  <div
    :class="styles.mask"
    data-app-player-play-area
    @click.self="handleClick"
    @dblclick.self="handleDoubleClick"
    @contextmenu.prevent="contextMenu.handleContextMenu"
  >
    <slot />
  </div>
</template>

<script setup lang="ts">
import { usePlayerContext } from '@/components/XPlayer/hooks/usePlayerProvide'
import { clsx } from '@/utils/clsx'

const styles = clsx({
  mask: 'relative flex-1',
})

const {
  fullscreen,
  playerCore: player,
  contextMenu,
} = usePlayerContext()

/** 处理单击事件 */
function handleClick() {
  player.value?.togglePlay()
}

/** 处理双击事件 */
function handleDoubleClick() {
  fullscreen.toggleFullscreen()
}
</script>
