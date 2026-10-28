<template>
  <SubtitlePreview
    v-if="subtitles.previewed.value"
    :items="subtitles.list.value"
    :preview-id="subtitles.previewed.value.id"
    :current-id="subtitles.current.value?.id"
    :current-time="playerCore?.canplay ? playerCore.currentTime - subtitles.getDelay(subtitles.previewed.value.id) : undefined"
    :can-apply="true"
    :can-seek="true"
    :can-return="true"
    :seek-disabled="seekDisabled"
    :apply-pending="subtitles.pending.value?.id === subtitles.previewed.value.id"
    :apply-error="subtitles.failedSubtitle.value?.id === subtitles.previewed.value.id ? subtitles.loadError.value : null"
    :load="subtitles.loadPreview"
    @update:preview-id="selectPreview"
    @back="subtitles.returnToList"
    @close="subtitles.closePanel"
    @apply="subtitles.applyPreview"
    @seek="subtitles.seekPreview"
  />
  <aside
    v-else
    ref="panel"
    aria-label="字幕"
    class="ui-surface-panel flex h-full min-h-0 w-full flex-col overflow-hidden rounded-[inherit]"
    @keydown.esc.stop.prevent="subtitles.closePanel"
    @keyup.esc.stop
  >
    <NavigationStack
      size="sm"
      fill
      :title="pageTitle"
      :page-key="page"
      :depth="page === 'list' ? 0 : 1"
      :can-go-back="page !== 'list'"
      back-label="返回字幕列表"
      close-label="关闭字幕面板"
      class="x-player-settings-surface x-player-settings-detail min-h-0 w-full"
      @back="back"
      @dismiss="subtitles.closePanel"
    >
      <div ref="content" tabindex="-1" role="region" :aria-label="pageTitle" class="outline-none">
        <div v-if="page === 'list'">
          <div class="mb-2 flex items-center justify-between gap-2">
            <Button size="xs" variant="ghost" :disabled="!subtitles.current.value" @click="previewCurrent">
              查看当前台词
            </Button>
            <Button ref="adjustTrigger" size="xs" variant="ghost" @click="navigate('adjust')">
              时间与显示
            </Button>
          </div>
          <SubtitleSettings ref="settings" @preview="previewSubtitle" />
        </div>
        <SubtitleAdjustments v-else-if="page === 'adjust'" />
        <SubtitleImport
          v-else
          :busy="subtitles.importing.value"
          :picking="picking"
          :error="pickError || subtitles.importError.value"
          :can-pick="!!ctx.rootProps.onSubtitlePick"
          @local="importLocal"
          @pick="pickSubtitle"
        />
      </div>
      <template v-if="page === 'list'" #actions>
        <div class="flex items-center justify-between gap-2">
          <Button ref="addTrigger" size="sm" variant="ghost" @click="navigate('add')">
            添加字幕
          </Button>
          <Button v-if="ctx.rootProps.onSubtitleRetry" size="sm" variant="ghost" :aria-disabled="subtitles.loading.value" @click="!subtitles.loading.value && ctx.rootProps.onSubtitleRetry()">
            {{ failedSources.length ? '重试查找' : '重新查找' }}
          </Button>
        </div>
      </template>
    </NavigationStack>
  </aside>
</template>

<script setup lang="ts">
import type { Subtitle } from '@/components/XPlayer/types'
import { Button, NavigationStack } from '@115master/ui'
import { computed, nextTick, onMounted, onScopeDispose, shallowRef, useTemplateRef } from 'vue'
import { SubtitlePreview } from '@/components/SubtitlePreview'
import { EVENTS } from '@/components/XPlayer/events'
import { usePlayerContext } from '@/components/XPlayer/hooks/usePlayerProvide'
import SubtitleAdjustments from './Controls/SubtitleAdjustments.vue'
import SubtitleImport from './Controls/SubtitleImport.vue'
import SubtitleSettings from './Controls/SubtitleSettings.vue'
import './Controls/PlayerControlSurface.css'

const ctx = usePlayerContext()
const { subtitles, playerCore } = ctx
const panel = useTemplateRef('panel')
const content = useTemplateRef('content')
const settings = useTemplateRef('settings')
const adjustTrigger = useTemplateRef('adjustTrigger')
const addTrigger = useTemplateRef('addTrigger')
const page = shallowRef<'list' | 'adjust' | 'add'>('list')
const pageTitle = computed(() => ({ list: '字幕', adjust: '时间与显示', add: '添加字幕' }[page.value]))
const failedSources = computed(() => ctx.rootProps.subtitlesFailedSources?.value ?? [])
const picking = shallowRef(false)
const pickError = shallowRef<string | null>(null)
let importRevision = 0
let previewReturn: { id: string, scrollTop: number } | undefined
const seekDisabled = computed(() => {
  const core = playerCore.value
  return !core?.canplay || !Number.isFinite(core.duration) || core.duration <= 0 || subtitles.previewSeeking.value
})

function focusClose() {
  panel.value?.querySelector<HTMLButtonElement>('[aria-label="关闭字幕面板"]')?.focus({ preventScroll: true })
}

onMounted(focusClose)

function previewSubtitle(subtitle: Subtitle, scrollTop: number) {
  previewReturn = { id: subtitle.id, scrollTop }
  subtitles.openPreview(subtitle)
}

function previewCurrent() {
  if (subtitles.current.value)
    previewSubtitle(subtitles.current.value, 0)
}

function selectPreview(id: string) {
  const item = subtitles.list.value.find(item => item.id === id)
  if (item)
    subtitles.openPreview(item)
}

async function showList() {
  page.value = 'list'
  await nextTick()
  if (previewReturn)
    settings.value?.restore(previewReturn)
  else
    focusClose()
  previewReturn = undefined
}

async function navigate(destination: 'adjust' | 'add') {
  page.value = destination
  await nextTick()
  if (page.value === destination)
    content.value?.focus({ preventScroll: true })
}

async function back() {
  const previous = page.value
  page.value = 'list'
  await nextTick()
  if (page.value !== 'list')
    return
  const trigger = previous === 'adjust' ? adjustTrigger.value : addTrigger.value
  trigger?.$el.focus({ preventScroll: true })
}

async function finishImport(revision: number, success: boolean) {
  if (revision !== importRevision || page.value !== 'add' || !subtitles.panelOpen.value)
    return
  if (success)
    page.value = 'list'
  await nextTick()
  content.value?.querySelector<HTMLElement>(success
    ? '[aria-pressed="true"]'
    : '[data-app-subtitle-pick]:not(:disabled)')?.focus({ preventScroll: true })
}

async function importLocal(file: File) {
  const revision = ++importRevision
  pickError.value = null
  const success = await subtitles.addLocalFile(file)
  if (success)
    await finishImport(revision, true)
}

async function pickSubtitle() {
  const pick = ctx.rootProps.onSubtitlePick
  if (!pick || picking.value)
    return
  const revision = ++importRevision
  picking.value = true
  pickError.value = null
  let success = false
  try {
    const subtitle = await pick()
    if (subtitle && revision === importRevision && subtitles.panelOpen.value)
      success = await subtitles.addSubtitle(subtitle)
  }
  catch (error) {
    if (revision === importRevision)
      pickError.value = error instanceof Error ? error.message : '字幕添加失败，请重试'
  }
  finally {
    if (revision === importRevision) {
      picking.value = false
      await finishImport(revision, success)
    }
  }
}

ctx.eventMitt.on(EVENTS.OPEN_SUBTITLE_SETTINGS, showList)
onScopeDispose(() => {
  importRevision++
  ctx.eventMitt.off(EVENTS.OPEN_SUBTITLE_SETTINGS, showList)
})
</script>
