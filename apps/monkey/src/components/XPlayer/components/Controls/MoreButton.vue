<template>
  <span ref="anchor" class="inline-flex">
    <Button
      variant="ghost"
      shape="circle"
      title="更多"
      aria-label="更多"
      aria-haspopup="dialog"
      :aria-expanded="open"
      :aria-controls="id"
      @click="toggle"
    >
      <Icon :name="I.MORE" :class="controlStyles.btn.icon" aria-hidden="true" />
    </Button>
  </span>
  <Popup
    :id="id"
    v-model:open="open"
    :anchor="anchor"
    :placement="placement"
    aria-label="播放器更多设置"
    material="none"
    class="flex w-64 max-w-[calc(100vw-1.25rem)]"
    :style="{ maxHeight: `${height}px` }"
    @closed="openPendingPanel"
  >
    <div class="x-player-settings-surface ui-surface-floating flex min-h-0 w-full overflow-hidden rounded-2xl" :class="page !== 'more' && 'x-player-settings-detail'">
      <NavigationStack
        size="sm"
        :show-header="page !== 'more'"
        :edge-fade="page !== 'more'"
        :title="title"
        :page-key="page"
        :depth="page === 'more' ? 0 : 1"
        :can-go-back="page !== 'more'"
        back-label="返回"
        close-label="关闭更多设置"
        @back="back"
        @dismiss="open = false"
      >
        <div ref="content" tabindex="-1" class="outline-none" role="group" :aria-label="title">
          <div v-if="page === 'more'" class="-mx-2 flex flex-col gap-0.5">
            <div class="x-player-more-subtitle hover:bg-base-content/10 flex min-h-9 items-center rounded-lg">
              <Button variant="ghost" size="sm" class="min-w-0 flex-1 justify-start gap-2 rounded-lg border-0 px-2" aria-label="字幕" data-app-player-setting="subtitle" @click="navigate('subtitle')">
                <Icon :name="I.SUBTITLES" size="custom" class="size-[1.125rem]" aria-hidden="true" />
                <span class="shrink-0">字幕</span>
                <span v-if="ctx.subtitles.current.value" class="min-w-0 flex-1 truncate text-right text-xs opacity-60" :title="ctx.subtitles.current.value.label">
                  {{ ctx.subtitles.current.value.label }}
                </span>
              </Button>
              <input
                type="checkbox" role="switch" aria-label="显示字幕" title="显示字幕"
                class="toggle toggle-sm toggle-primary shrink-0"
                :checked="!!ctx.subtitles.current.value || !!ctx.subtitles.pending.value"
                :disabled="!ctx.subtitles.hasSubtitles.value && !ctx.subtitles.current.value && !ctx.subtitles.pending.value"
                :aria-busy="!ctx.subtitles.current.value && !!ctx.subtitles.pending.value"
                @change="ctx.subtitles.toggleEnabled()"
              >
              <Button variant="ghost" size="sm" shape="square" class="shrink-0 rounded-lg" aria-label="打开字幕列表" @click="navigate('subtitle')">
                <Icon :name="I.RIGHT" size="sm" class="opacity-60" aria-hidden="true" />
              </Button>
            </div>
            <Button
              v-for="(item, key) in options"
              :key="key"
              variant="ghost"
              size="sm"
              class="group min-h-9 w-full justify-start gap-2 rounded-lg border-0 px-2"
              :aria-label="item.label"
              :data-app-player-setting="key"
              :disabled="item.disabled"
              @click="navigate(key)"
            >
              <Icon :name="item.icon" size="custom" class="size-[1.125rem]" aria-hidden="true" />
              <span class="flex-1 text-left">{{ item.label }}</span>
              <span v-if="item.detail" class="max-w-24 truncate text-xs opacity-60 group-disabled:opacity-100" :title="item.detail">{{ item.detail }}</span>
              <Icon :name="I.RIGHT" size="sm" class="opacity-60 group-disabled:opacity-100" aria-hidden="true" />
            </Button>
          </div>
          <PlaybackRateSettings v-else-if="page === 'rate'" />
          <TransformSettings v-else-if="page === 'transform'" />
          <VideoEnhanceSettings v-else-if="page === 'color'" />
          <AudioTrackSettings v-else />
        </div>
      </NavigationStack>
    </div>
  </Popup>
</template>

<script setup lang="ts">
import type { PopupPlacement } from '@115master/ui'
import { Button, NavigationStack, Popup } from '@115master/ui'
import { useElementBounding, useWindowSize } from '@vueuse/core'
import { computed, nextTick, shallowRef, useId, watch } from 'vue'
import { EVENTS } from '@/components/XPlayer/events'
import { usePlayerContext } from '@/components/XPlayer/hooks/usePlayerProvide'
import { controlStyles } from '@/components/XPlayer/styles/common'
import { I, Icon } from '@/icons'
import { canSwitchAudioTrack } from './audioTrack'
import AudioTrackSettings from './AudioTrackSettings.vue'
import PlaybackRateSettings from './PlaybackRateSettings.vue'
import TransformSettings from './TransformSettings.vue'
import VideoEnhanceSettings from './VideoEnhanceSettings.vue'
import './PlayerControlSurface.css'

const ctx = usePlayerContext()
const anchor = shallowRef<HTMLElement>()
const content = shallowRef<HTMLElement>()
const open = shallowRef(false)
const id = useId()
const options = computed(() => ({
  audio: { label: '音轨', icon: I.AUDIO_TRACK, disabled: !canSwitchAudioTrack(ctx.playerCore.value), detail: '' },
  rate: { label: '倍速', icon: I.PLAYBACK_RATE, disabled: !ctx.playerCore.value?.canplay, detail: `${ctx.playbackRate.current.value}×` },
  transform: { label: '画面变换', icon: I.TRANSFORM, disabled: false, detail: '' },
  color: { label: '视频色彩', icon: I.COLOR_ADJUST, disabled: false, detail: '' },
  preferences: { label: '播放偏好', icon: I.SETTINGS, disabled: false, detail: '' },
}))
const page = shallowRef<Exclude<keyof typeof options.value, 'preferences'> | 'more'>('more')
const title = computed(() => page.value === 'more' ? '更多' : options.value[page.value].label)
const bounds = useElementBounding(anchor)
const viewport = useWindowSize()
const above = computed(() => Math.max(0, bounds.top.value - 18))
const below = computed(() => Math.max(0, viewport.height.value - bounds.bottom.value - 18))
/** 各层共用同一锚点和可用高度，长内容滚动，避免切页时翻到控制栏另一侧。 */
const placement = computed<PopupPlacement>(() => above.value >= 160 || above.value >= below.value ? 'top-end' : 'bottom-end')
const height = computed(() => Math.min(480, placement.value === 'top-end' ? above.value : below.value))
let pendingPanel: 'subtitle' | 'preferences' | undefined

async function openPendingPanel() {
  /** 先完成更多菜单的焦点归还，再进入侧栏或偏好设置。 */
  await nextTick()
  const panel = pendingPanel
  pendingPanel = undefined
  if (panel === 'subtitle')
    ctx.eventMitt.emit(EVENTS.OPEN_SUBTITLE_SETTINGS, undefined)
  else if (panel === 'preferences')
    ctx.contextMenu.openSettings('play')
}

watch(() => ctx.rootProps.sources.value, () => pendingPanel = undefined)

function toggle() {
  pendingPanel = undefined
  page.value = 'more'
  open.value = !open.value
}

async function navigate(key: keyof typeof options.value | 'subtitle') {
  if (key === 'subtitle' || key === 'preferences') {
    pendingPanel = key
    open.value = false
    return
  }
  page.value = key
  await nextTick()
  if (open.value)
    content.value?.focus({ preventScroll: true })
}

async function back() {
  const previous = page.value
  page.value = 'more'
  await nextTick()
  if (open.value)
    content.value?.querySelector<HTMLButtonElement>(`[data-app-player-setting="${previous}"]`)?.focus({ preventScroll: true })
}
</script>
