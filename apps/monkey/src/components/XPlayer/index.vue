<template>
  <div
    ref="rootRef"
    :class="[
      styles.root,
      { [styles.fullscreen]: fullscreen.isFullscreen },
    ]"
  >
    <PopupHost class="contents" @active-change="handlePopupActive">
      <PlayerViewport class="h-full">
        <!-- SVG滤镜定义，使用v-html渲染 -->
        <div v-html="videoEnhance.renderFilter.value" />

        <!-- 视频容器 -->
        <div
          ref="playerElementRef"
          :class="styles.videoPlayer"
          :style="[
            transform.transformStyle.value,
            videoEnhance.getFilterStyle.value,
          ]"
        />

        <!-- 播放/暂停动画 -->
        <PlayAnimation v-if="!$slots.overlay" />

        <SeekAnimation :feedback="ctx.seekFeedback.message.value" />

        <!-- 视频控制栏 -->
        <Controls>
          <ControlsHeader>
            <template v-if="$slots.headerLeading" #leading>
              <slot name="headerLeading" v-bind="{ ctx }" />
            </template>
            <template #left>
              <slot name="headerLeft" v-bind="{ ctx }" />
            </template>
            <template v-if="$slots.headerDetails" #details>
              <slot name="headerDetails" v-bind="{ ctx }" />
            </template>
            <template #right>
              <div class="flex items-center gap-2">
                <SourceWarning :warning="source.warning.value" />
                <slot name="headerRight" v-bind="{ ctx }" />
              </div>
            </template>
          </ControlsHeader>
          <ControlsMask />
          <Subtitle />
          <ControlsBar />
        </Controls>

        <!-- 状态HUD显示 -->
        <HUD />

        <slot name="overlay" />

        <!-- 错误提示 -->
        <div
          v-if="source.loadError.value || playerCore?.loadError"
          class="player-backdrop ui-z-elevated pointer-events-none absolute inset-0 flex items-center justify-center"
        >
          <ErrorStatusFeedback
            class="pointer-events-auto"
            :error="source.loadError.value || playerCore?.loadError"
            title="播放器错误"
            detail-label="查看播放器错误"
            close-label="忽略错误"
            :on-close="closeError"
          />
        </div>

        <!-- 加载动画 -->
        <Loading v-else-if="playerCore?.isLoading" />

        <!-- 播放信息面板 -->
        <PlaybackInfo />

        <!-- 右键菜单 -->
        <ActionMenu
          :open="contextMenu.visible.value"
          :position="contextMenu.position.value"
          :groups="contextMenu.groups.value"
          aria-label="播放器操作"
          @update:open="(visible: boolean) => contextMenu.visible.value = visible"
        />

        <!-- 恢复容器 -->
        <div
          v-if="source.isInterrupt.value"
          :class="styles.resumeContainer"
        >
          <Button variant="solid" :class="styles.resumeButton" @click="source.resumeSource">
            恢复播放
          </Button>
        </div>
        <template #drawer>
          <slot name="sideDrawer" />
        </template>
      </PlayerViewport>
    </PopupHost>
  </div>
</template>

<script setup lang="ts">
import type { PlayerContext } from './hooks/usePlayerProvide'
import type { XPlayerEmit, XPlayerProps } from './types'
import { ActionMenu, Button, PopupHost } from '@115master/ui'
import { shallowRef, watch } from 'vue'
import { ErrorStatusFeedback } from '@/components/ErrorStatusFeedback'
import { clsx } from '@/utils/clsx'
import ControlsBar from './components/Controls/ControlBar.vue'
import ControlsHeader from './components/Controls/ControlHeader.vue'
import ControlsMask from './components/Controls/ControlMask.vue'
import Controls from './components/Controls/index.vue'
import SourceWarning from './components/Controls/SourceWarning.vue'
import HUD from './components/HUD/index.vue'
import Loading from './components/Loading/index.vue'
import PlayAnimation from './components/PlayAnimation/index.vue'
import PlaybackInfo from './components/PlaybackInfo/index.vue'
import PlayerViewport from './components/PlayerViewport.vue'
import SeekAnimation from './components/SeekAnimation/index.vue'
import { FAST_JUMP_OFFSET, HIGH_FAST_JUMP_OFFSET } from './components/Shortcuts/shortcuts.const'
import Subtitle from './components/Subtitle/index.vue'
import { usePlayerProvide } from './hooks/usePlayerProvide'
import { DEFAULT_SUBTITLE_APPEARANCE } from './subtitleAppearance'
import './player-backdrop.css'

/** 属性 */
const props = withDefaults(defineProps<XPlayerProps>(), {
  onThumbnailRequest: undefined,
  onSubtitleChange: undefined,
  subtitleAppearance: () => ({ ...DEFAULT_SUBTITLE_APPEARANCE }),
  hlsConfig: () => ({}),
  avPlayerConfig: () => ({}),
  quality: 0,
  longPressPlaybackRate: 15,
  seekSeconds: FAST_JUMP_OFFSET,
  highSpeedSeekSeconds: HIGH_FAST_JUMP_OFFSET,
  percentageSeek: 10,
})

/** 事件 */
const emit = defineEmits<XPlayerEmit>()

/** 插槽 */
defineSlots<{
  /** 头部返回入口 */
  headerLeading?: (props: { ctx: PlayerContext }) => void
  /** 头部左侧插槽 */
  headerLeft: (props: { ctx: PlayerContext }) => void
  /** 头部辅助信息 */
  headerDetails?: (props: { ctx: PlayerContext }) => void
  /** 头部右侧插槽 */
  headerRight: (props: { ctx: PlayerContext }) => void
  overlay?: () => void
  sideDrawer?: () => void
}>()

const styles = clsx({
  root: 'relative bg-black',
  fullscreen: 'w-100vw h-100vh',
  container: 'relative h-full w-full overflow-hidden',
  videoPlayer: 'flex h-full w-full items-center justify-center',
  resumeContainer:
    'ui-z-cover absolute inset-0 flex items-center justify-center bg-black/90',
  resumeButton: '',
})

/** 根元素 */
const rootRef = shallowRef<HTMLElement | null>(null)
/** 原生视频元素 */
const playerElementRef = shallowRef<HTMLDivElement | null>(null)
/** 视频播放器上下文 */
const ctx = usePlayerProvide(
  {
    rootRef,
    playerElementRef,
  },
  props,
  emit,
)

const {
  fullscreen,
  source,
  transform,
  videoEnhance,
  playerCore,
  controls,
  contextMenu,
} = ctx

function handlePopupActive(active: boolean) {
  ctx.popupActive.value = active
  controls.setHasOpenPopup(active)
  controls.setDisabledHideOnMouseLeave(active)
}

function closeError() {
  source.loadError.value = undefined
  if (playerCore.value)
    playerCore.value.loadError = undefined
}

// 监听控制栏可见性，直接设置光标样式
watch(
  () => controls.visible.value,
  (visible) => {
    if (rootRef.value) {
      rootRef.value.style.cursor = visible ? 'auto' : 'none'
    }
  },
  { immediate: true },
)

// 暴露方法
defineExpose({
  togglePlay: playerCore.value?.togglePlay,
  interruptSource: source.interruptSource,
  seekTo: playerCore.value?.seek,
  wakeControls: controls.wake,
})
</script>
