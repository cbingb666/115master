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
    @opened="restorePreviewFocus"
    @closed="openPendingPreview"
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
          <SubtitleSettings v-else-if="page === 'subtitle'" ref="subtitleSettings" @preview="previewSubtitle" />
          <PlaybackRateSettings v-else-if="page === 'rate'" />
          <TransformSettings v-else-if="page === 'transform'" />
          <VideoEnhanceSettings v-else-if="page === 'color'" />
          <AudioTrackSettings v-else />
        </div>
        <template v-if="page === 'subtitle'" #actions>
          <Button
            variant="solid"
            size="sm"
            block
            class="x-player-settings-reset h-8 rounded-lg border-0"
            :disabled="!ctx.subtitles.current.value"
            @click="ctx.subtitles.change(null)"
          >
            <Icon :name="I.SUBTITLES_OFF" size="sm" aria-hidden="true" />
            关闭字幕
          </Button>
        </template>
      </NavigationStack>
    </div>
  </Popup>
</template>

<script setup lang="ts">
import type { PopupPlacement } from '@115master/ui'
import type { Subtitle } from '@/components/XPlayer/types'
import { Button, NavigationStack, Popup } from '@115master/ui'
import { useElementBounding, useWindowSize } from '@vueuse/core'
import { computed, nextTick, onScopeDispose, shallowRef, useId, useTemplateRef, watch } from 'vue'
import { EVENTS } from '@/components/XPlayer/events'
import { usePlayerContext } from '@/components/XPlayer/hooks/usePlayerProvide'
import { controlStyles } from '@/components/XPlayer/styles/common'
import { I, Icon } from '@/icons'
import { canSwitchAudioTrack } from './audioTrack'
import AudioTrackSettings from './AudioTrackSettings.vue'
import PlaybackRateSettings from './PlaybackRateSettings.vue'
import SubtitleSettings from './SubtitleSettings.vue'
import TransformSettings from './TransformSettings.vue'
import VideoEnhanceSettings from './VideoEnhanceSettings.vue'
import './PlayerControlSurface.css'

const ctx = usePlayerContext()
const anchor = shallowRef<HTMLElement>()
const content = shallowRef<HTMLElement>()
const subtitleSettings = useTemplateRef('subtitleSettings')
const open = shallowRef(false)
const id = useId()
const options = computed(() => ({
  subtitle: {
    label: '字幕',
    icon: I.SUBTITLES,
    disabled: ctx.subtitles.loading.value || !ctx.subtitles.ready.value || !ctx.subtitles.hasSubtitles.value,
    detail: ctx.subtitles.loading.value || !ctx.subtitles.ready.value
      ? '加载中'
      : !ctx.subtitles.hasSubtitles.value ? '未找到字幕' : ctx.subtitles.current.value?.label ?? '关闭',
  },
  audio: { label: '音轨', icon: I.AUDIO_TRACK, disabled: !canSwitchAudioTrack(ctx.playerCore.value), detail: '' },
  rate: { label: '倍速', icon: I.PLAYBACK_RATE, disabled: !ctx.playerCore.value?.canplay, detail: `${ctx.playbackRate.current.value}×` },
  transform: { label: '画面变换', icon: I.TRANSFORM, disabled: false, detail: '' },
  color: { label: '视频色彩', icon: I.COLOR_ADJUST, disabled: false, detail: '' },
}))
const page = shallowRef<keyof typeof options.value | 'more'>('more')
const title = computed(() => page.value === 'more' ? '更多' : options.value[page.value].label)
const bounds = useElementBounding(anchor)
const viewport = useWindowSize()
const above = computed(() => Math.max(0, bounds.top.value - 18))
const below = computed(() => Math.max(0, viewport.height.value - bounds.bottom.value - 18))
/** 各层共用同一锚点和可用高度，长内容滚动，避免切页时翻到控制栏另一侧。 */
const placement = computed<PopupPlacement>(() => above.value >= 160 || above.value >= below.value ? 'top-end' : 'bottom-end')
const height = computed(() => Math.min(480, placement.value === 'top-end' ? above.value : below.value))

let previewReturn: {
  id: string
  scrollTop: number
  list: typeof ctx.subtitles.list.value
  sources: typeof ctx.rootProps.sources.value
} | undefined
let pendingPreview: Subtitle | undefined

function previewSubtitle(subtitle: Subtitle, scrollTop: number) {
  previewReturn = { id: subtitle.id, scrollTop, list: ctx.subtitles.list.value, sources: ctx.rootProps.sources.value }
  pendingPreview = subtitle
  open.value = false
}

function openPendingPreview() {
  const subtitle = pendingPreview
  pendingPreview = undefined
  if (!subtitle || !previewReturn || previewReturn.list !== ctx.subtitles.list.value || previewReturn.sources !== ctx.rootProps.sources.value)
    return
  /** 等 Popup 结算焦点后挂载侧栏，避免它把阅读焦点还给“更多”。 */
  ctx.subtitles.openPreview(subtitle)
}

watch(ctx.subtitles.previewId, (id, previous) => {
  if (id) {
    open.value = false
    return
  }
  if (!previous || !previewReturn)
    return
  if (previewReturn.list !== ctx.subtitles.list.value || previewReturn.sources !== ctx.rootProps.sources.value) {
    previewReturn = undefined
    return
  }
  page.value = 'subtitle'
  /** 为重新进入的 Popup 保留可返回的锚点，再由 opened 恢复列表内的原操作。 */
  anchor.value?.querySelector<HTMLButtonElement>('button')?.focus({ preventScroll: true })
  open.value = true
})

function restorePreviewFocus() {
  if (!previewReturn)
    return
  subtitleSettings.value?.restore(previewReturn)
  previewReturn = undefined
}

function openSubtitles() {
  previewReturn = undefined
  pendingPreview = undefined
  page.value = 'subtitle'
  open.value = true
}

ctx.eventMitt.on(EVENTS.OPEN_SUBTITLE_SETTINGS, openSubtitles)
onScopeDispose(() => ctx.eventMitt.off(EVENTS.OPEN_SUBTITLE_SETTINGS, openSubtitles))

function toggle() {
  previewReturn = undefined
  pendingPreview = undefined
  page.value = 'more'
  open.value = !open.value
}

async function navigate(key: keyof typeof options.value) {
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
