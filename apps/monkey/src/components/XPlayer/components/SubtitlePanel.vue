<template>
  <aside
    :aria-label="subtitles.previewed.value ? '字幕预览' : '字幕'"
    class="x-player-settings-surface x-player-subtitle-surface ui-surface-panel flex h-full min-h-0 w-full flex-col overflow-hidden rounded-[inherit]"
    @keydown.esc.stop.prevent="subtitles.closePanel"
    @keyup.esc.stop
  >
    <NavigationStack
      size="sm"
      fill
      :show-header="false"
      :title="subtitles.previewed.value ? '字幕内容' : pageTitle"
      :page-key="navigationPage"
      :depth="navigationPage === 'main' ? 0 : 1"
      close-label="关闭字幕面板"
      class="x-player-subtitle-navigation min-h-0 w-full"
    >
      <SubtitlePreview
        v-if="subtitles.previewed.value"
        class="x-player-subtitle-preview"
        role="presentation"
        :aria-label="undefined"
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
      <div v-else class="flex h-full min-h-0 flex-col">
        <SubtitlePanelHeader ref="header" :title="page === 'add' ? '添加字幕' : '字幕'" close-label="关闭字幕面板" :can-return="page === 'add'" @back="back" @close="subtitles.closePanel" />
        <SubtitleTabs v-if="page !== 'add'" ref="tabs" :id-prefix="id" :items="navigationTabs" :model-value="page === 'adjust' ? 'adjust' : 'list'" label="字幕面板页面" @update:model-value="selectTab" />
        <div v-if="page !== 'add' && subtitles.loadError.value" role="alert" class="text-error mx-4 my-2 space-y-2 text-sm [overflow-wrap:anywhere]">
          <p class="line-clamp-2" :title="subtitles.failedSubtitle.value?.label">
            {{ subtitles.failedSubtitle.value?.label }}
          </p>
          <p>{{ subtitles.loadError.value }}</p>
          <p v-if="subtitles.current.value" class="ui-text-muted line-clamp-2 text-xs" :title="`仍在使用 ${subtitles.current.value.label}`">
            仍在使用 {{ subtitles.current.value.label }}
          </p>
          <Button ref="selectionRetry" size="sm" variant="ghost" :aria-disabled="!!subtitles.pending.value" @click="!subtitles.pending.value && retrySelection()">
            重试启用
          </Button>
        </div>
        <div v-if="page === 'list' && (subtitles.hasSubtitles.value || subtitles.current.value || subtitles.pending.value)" class="shrink-0 px-4 pt-3">
          <label v-if="subtitles.hasSubtitles.value || subtitles.current.value || subtitles.pending.value" class="flex min-h-11 cursor-pointer items-center justify-between gap-3">
            <span class="text-sm font-medium">显示字幕</span>
            <span class="flex items-center gap-3">
              <span role="status" aria-label="字幕显示状态" class="ui-text-muted text-xs">{{ subtitles.current.value ? '已开启' : subtitles.pending.value ? '正在开启…' : '已关闭' }}</span>
              <input
                type="checkbox"
                role="switch"
                aria-label="显示字幕"
                class="toggle toggle-sm toggle-primary"
                :checked="!!subtitles.current.value || !!subtitles.pending.value"
                :aria-busy="!subtitles.current.value && !!subtitles.pending.value"
                @change="subtitles.current.value || subtitles.pending.value ? subtitles.change(null) : subtitles.toggleEnabled()"
              >
            </span>
          </label>
          <div v-if="subtitles.hasSubtitles.value" class="flex min-h-12 items-center justify-between gap-2">
            <h3 class="ui-text-muted text-xs">
              可用字幕 · {{ subtitles.total.value }}
            </h3>
            <div class="flex items-center gap-1">
              <Button ref="addTrigger" size="sm" color="primary" variant="ghost" @click="navigate('add')">
                <Icon :name="I.PLUS" size="sm" aria-hidden="true" />
                添加字幕
              </Button>
              <Button v-if="ctx.rootProps.onSubtitleRetry" size="sm" shape="square" variant="ghost" :aria-label="retryLabel" :title="retryLabel" :aria-disabled="subtitles.loading.value" @click="retrySearch">
                <Icon :name="subtitles.loading.value ? I.LOADING : I.RESTART" size="sm" :class="{ 'animate-spin': subtitles.loading.value }" aria-hidden="true" />
              </Button>
            </div>
          </div>
        </div>
        <NavigationStack
          size="sm"
          fill
          :show-header="false"
          :title="pageTitle"
          :page-key="page"
          close-label="关闭字幕面板"
          class="min-h-0 w-full"
        >
          <div :id="`${id}-${page}`" ref="content" tabindex="-1" :role="page === 'add' ? 'region' : 'tabpanel'" :aria-label="pageTitle" :aria-labelledby="page === 'add' ? undefined : `${id}-${page}-tab`" class="outline-none">
            <div v-if="page === 'list'" class="py-1">
              <SubtitleSettings ref="settings" @preview="previewSubtitle">
                <template #empty-actions>
                  <div class="flex flex-wrap items-center justify-center gap-2">
                    <Button ref="addTrigger" size="sm" color="primary" variant="solid" @click="navigate('add')">
                      <Icon :name="I.PLUS" size="sm" aria-hidden="true" />
                      添加字幕
                    </Button>
                    <Button v-if="ctx.rootProps.onSubtitleRetry" size="sm" variant="ghost" :aria-disabled="subtitles.loading.value" @click="retrySearch">
                      {{ retryLabel }}
                    </Button>
                  </div>
                </template>
              </SubtitleSettings>
            </div>
            <SubtitleAdjustments v-else-if="page === 'adjust'" @select="subtitles.hasSubtitles.value ? selectTab('list', true) : navigate('add')" />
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
        </NavigationStack>
      </div>
    </NavigationStack>
  </aside>
</template>

<script setup lang="ts">
import type { Subtitle } from '@/components/XPlayer/types'
import { Button, NavigationStack } from '@115master/ui'
import { computed, nextTick, onMounted, onScopeDispose, shallowRef, useId, useTemplateRef } from 'vue'
import SubtitlePanelHeader from '@/components/SubtitlePanelHeader.vue'
import { SubtitlePreview } from '@/components/SubtitlePreview'
import SubtitleTabs from '@/components/SubtitleTabs.vue'
import { EVENTS } from '@/components/XPlayer/events'
import { usePlayerContext } from '@/components/XPlayer/hooks/usePlayerProvide'
import { I, Icon } from '@/icons'
import SubtitleAdjustments from './Controls/SubtitleAdjustments.vue'
import SubtitleImport from './Controls/SubtitleImport.vue'
import SubtitleSettings from './Controls/SubtitleSettings.vue'
import './Controls/PlayerControlSurface.css'

const ctx = usePlayerContext()
const { subtitles, playerCore } = ctx
const content = useTemplateRef('content')
const settings = useTemplateRef('settings')
const id = useId()
const header = useTemplateRef('header')
const tabs = useTemplateRef<{ focus: (value: 'list' | 'adjust') => void }>('tabs')
const addTrigger = useTemplateRef('addTrigger')
const selectionRetry = useTemplateRef('selectionRetry')
const page = shallowRef<'list' | 'adjust' | 'add'>('list')
const navigationTabs = computed(() => [
  { value: 'list' as const, label: '字幕文件', controls: page.value === 'list' ? `${id}-list` : undefined },
  { value: 'adjust' as const, label: '时间与显示', controls: page.value === 'adjust' ? `${id}-adjust` : undefined },
])
const navigationPage = computed(() => subtitles.previewed.value ? 'preview' : page.value === 'add' ? 'add' : 'main')
const pageTitle = computed(() => ({ list: '字幕', adjust: '时间与显示', add: '添加字幕' }[page.value]))
const failedSources = computed(() => ctx.rootProps.subtitlesFailedSources?.value ?? [])
const retryLabel = computed(() => failedSources.value.length ? '重试查找' : '重新查找')
const picking = shallowRef(false)
const pickError = shallowRef<string | null>(null)
let importRevision = 0
let previewReturn: { id: string, scrollTop: number } | undefined
const seekDisabled = computed(() => {
  const core = playerCore.value
  return !core?.canplay || !Number.isFinite(core.duration) || core.duration <= 0 || subtitles.previewSeeking.value
})

function focusClose() {
  header.value?.focusClose()
}

onMounted(focusClose)

function previewSubtitle(subtitle: Subtitle, scrollTop: number) {
  previewReturn = { id: subtitle.id, scrollTop }
  subtitles.openPreview(subtitle)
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
  if (page.value === destination) {
    scrollToStart()
    content.value?.focus({ preventScroll: true })
  }
}

async function selectTab(destination: 'list' | 'adjust', focus = false) {
  const changed = page.value !== destination
  page.value = destination
  await nextTick()
  if (changed && destination === 'adjust')
    scrollToStart()
  if (focus)
    tabs.value?.focus(destination)
}

function scrollToStart() {
  for (let container = content.value?.parentElement; container; container = container.parentElement) {
    if (['auto', 'scroll'].includes(getComputedStyle(container).overflowY)) {
      container.scrollTo({ top: 0, behavior: 'instant' })
      return
    }
  }
}

function retrySearch() {
  if (!subtitles.loading.value)
    ctx.rootProps.onSubtitleRetry?.()
}

async function retrySelection() {
  const success = await subtitles.retryChange()
  await nextTick()
  if (!subtitles.panelOpen.value)
    return
  if (success) {
    const target = content.value?.querySelector<HTMLElement>('[aria-pressed="true"], input:not(:disabled)') ?? content.value
    target?.focus({ preventScroll: true })
  }
  else {
    selectionRetry.value?.$el.focus({ preventScroll: true })
  }
}

async function back() {
  page.value = 'list'
  await nextTick()
  if (page.value === 'list')
    addTrigger.value?.$el.focus({ preventScroll: true })
}

async function finishImport(revision: number, success: boolean, source: 'local' | 'drive') {
  if (revision !== importRevision || page.value !== 'add' || !subtitles.panelOpen.value)
    return
  if (success)
    page.value = 'list'
  await nextTick()
  content.value?.querySelector<HTMLElement>(success
    ? '[aria-pressed="true"]'
    : source === 'local' ? '[data-app-subtitle-local]:not(:disabled)' : '[data-app-subtitle-pick]:not(:disabled)')?.focus({ preventScroll: true })
}

async function importLocal(file: File) {
  const revision = ++importRevision
  pickError.value = null
  const success = await subtitles.addLocalFile(file)
  await finishImport(revision, success, 'local')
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
      await finishImport(revision, success, 'drive')
    }
  }
}

ctx.eventMitt.on(EVENTS.OPEN_SUBTITLE_SETTINGS, showList)
onScopeDispose(() => {
  importRevision++
  ctx.eventMitt.off(EVENTS.OPEN_SUBTITLE_SETTINGS, showList)
})
</script>
