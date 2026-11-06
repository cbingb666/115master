<template>
  <SubtitlePreview
    v-if="previewId"
    :items="results"
    :preview-id="previewId"
    :current-id="subtitles.current.value?.id"
    :can-apply="true"
    :can-return="true"
    back-label="返回搜索结果"
    :apply-pending="subtitles.pending.value?.id === previewId"
    :apply-error="subtitleError(previewId)"
    :load="loadPreview"
    @update:preview-id="previewId = $event"
    @back="returnToResults"
    @close="$emit('close')"
    @apply="apply"
  />
  <div v-else class="flex h-full min-h-0 flex-col">
    <SubtitlePanelHeader title="在线搜索" close-label="关闭字幕面板" can-return @back="$emit('back')" @close="$emit('close')" />
    <form class="shrink-0 space-y-2 px-4 pt-4 pb-3" @submit.prevent="run()">
      <div class="flex items-center gap-2">
        <Input :id="`${id}-keyword`" ref="input" v-model="keyword" size="sm" aria-label="字幕关键词" placeholder="输入片名、剧集或编号" autocomplete="off" :maxlength="200" :aria-describedby="`${id}-hint`" class="app-field-soft min-w-0 flex-1">
          <template v-if="keyword" #suffix>
            <Button type="button" variant="ghost" size="xs" shape="square" class="ui-text-muted hover:bg-base-content/10 hover:text-base-content active:bg-base-content/15 border-0" aria-label="清空搜索" title="清空搜索" @click="clearKeyword">
              <Icon :name="I.CLOSE" size="xs" aria-hidden="true" />
            </Button>
          </template>
        </Input>
        <Button type="submit" size="sm" color="primary" variant="solid" :disabled="!keyword.trim() || (loading && keyword.trim() === searchedKeyword)">
          搜索
        </Button>
      </div>
      <div class="flex min-h-8 items-center justify-between gap-2">
        <p :id="`${id}-hint`" class="ui-text-muted text-xs leading-5">
          来源：迅雷、Subtitle Cat
        </p>
        <div class="flex items-center gap-1">
          <SubtitleSourceWarning v-if="failedSources.length" :sources="failedSources" />
          <Button v-if="loading" size="sm" variant="ghost" @click="cancel">
            停止搜索
          </Button>
        </div>
      </div>
    </form>
    <div class="relative isolate flex min-h-0 flex-1 flex-col">
      <Progress :active="loading" placement="container" />
      <div ref="resultsElement" :class="scrollbar('sm')" class="min-h-0 flex-1 overflow-auto overscroll-contain px-4 pb-4">
        <div v-if="loading && initialSearch" role="status" class="ui-text-muted flex min-h-full flex-col items-center justify-center gap-3 text-sm">
          <span class="loading loading-spinner size-6" aria-hidden="true" />
          <span>正在搜索…</span>
        </div>
        <span v-else-if="loading" role="status" aria-label="正在搜索" class="sr-only" />
        <p v-else-if="stopped" role="status" class="ui-text-muted py-3 text-sm">
          搜索已停止
        </p>
        <p v-if="!loading && (error || (failedSources.length && !results.length))" role="alert" class="ui-text-muted py-4 text-sm leading-5">
          {{ error || '暂时无法获取字幕，请重试' }}
        </p>
        <template v-if="results.length">
          <ul class="-mx-4 flex flex-col">
            <li v-for="item in results" :key="item.id" class="x-player-subtitle-row even:bg-base-content/[0.03] hover:bg-base-content/5 dark:hover:bg-base-content/10 relative grid grid-cols-[minmax(0,1fr)_2rem_2rem] items-center gap-1 pr-4" :data-selected="subtitles.current.value?.id === item.id">
              <Button
                variant="ghost"
                size="sm"
                class="x-player-subtitle-select h-17 min-w-0 flex-1 justify-start gap-2 rounded-lg border-0 px-4 py-3 text-left"
                :aria-label="`使用 ${item.label}`"
                :data-app-search-apply="item.id"
                :aria-pressed="subtitles.current.value?.id === item.id"
                :aria-busy="subtitles.pending.value?.id === item.id"
                :aria-disabled="subtitles.pending.value?.id === item.id || subtitles.current.value?.id === item.id"
                @click="apply(item.id)"
              >
                <SubtitleDisplay
                  :label="item.label"
                  :format="item.format"
                  :source="item.source"
                  :selected="subtitles.current.value?.id === item.id"
                />
              </Button>
              <span class="x-player-subtitle-current flex size-8 shrink-0 items-center justify-center" aria-hidden="true">
                <Icon v-if="subtitles.current.value?.id === item.id" :name="I.CHECK" size="sm" class="text-primary" />
              </span>
              <Button size="sm" shape="square" variant="ghost" class="x-player-subtitle-preview-action shrink-0" title="查看内容" :aria-label="`查看 ${item.label}`" :data-app-search-preview="item.id" @click="openPreview(item.id)">
                <Icon :name="I.VIEW" size="sm" aria-hidden="true" />
              </Button>
              <div v-if="subtitleError(item.id)" class="col-span-full space-y-1 px-2 pb-2">
                <p role="alert" class="text-error text-xs [overflow-wrap:anywhere]">
                  {{ subtitleError(item.id) }}
                </p>
                <Button size="sm" variant="ghost" :aria-label="`重试使用 ${item.label}`" @click="retry(item.id)">
                  重试使用
                </Button>
              </div>
            </li>
          </ul>
          <div class="divider ui-text-muted text-xs">
            共 {{ results.length }} 份字幕
          </div>
        </template>
        <Empty v-else-if="!loading && searchedKeyword && !stopped && !error && !failedSources.length" description="未找到相关字幕" size="sm" class="py-10" role="status">
          <template #icon>
            <Icon :name="I.SEARCH" aria-hidden="true" />
          </template>
          <p class="ui-text-muted mt-2 text-xs">
            试试其他关键词
          </p>
        </Empty>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import type { InputHandle } from '@115master/ui'
import { Button, Empty, Input, Progress, scrollbar } from '@115master/ui'
import { nextTick, onBeforeUnmount, onMounted, shallowRef, useId, useTemplateRef } from 'vue'
import SubtitlePanelHeader from '@/components/SubtitlePanelHeader.vue'
import { SubtitlePreview } from '@/components/SubtitlePreview'
import SubtitleDisplay from '@/components/XPlayer/components/SubtitleDisplay.vue'
import { usePlayerContext } from '@/components/XPlayer/hooks/usePlayerProvide'
import { I, Icon } from '@/icons'
import SubtitleSourceWarning from './SubtitleSourceWarning.vue'

defineEmits<{ back: [], close: [] }>()
const { subtitles, subtitleSearch } = usePlayerContext()
const { keyword, searchedKeyword, results, loading, stopped, error, failedSources, run: search, cancel } = subtitleSearch
const id = useId()
const input = useTemplateRef<InputHandle>('input')
const resultsElement = useTemplateRef('resultsElement')
const previewId = shallowRef<string | null>(null)
const initialSearch = shallowRef(!searchedKeyword.value)
const applyFailure = shallowRef<{ id: string, message: string } | null>(null)
let scrollTop = subtitleSearch.scrollTop.value
let disposed = false
let searchRevision = 0
onMounted(() => {
  if (resultsElement.value)
    resultsElement.value.scrollTop = scrollTop
  input.value?.focus({ preventScroll: true })
})
onBeforeUnmount(() => {
  disposed = true
  // 换片已清理的现场不能被旧页面卸载时的滚动位置写回。
  if (searchedKeyword.value)
    subtitleSearch.scrollTop.value = resultsElement.value?.scrollTop ?? scrollTop
  cancel()
})

function clearKeyword() {
  keyword.value = ''
  input.value?.focus({ preventScroll: true })
}

function run() {
  initialSearch.value = !searchedKeyword.value
  searchRevision++
  applyFailure.value = null
  return search()
}

function subtitleError(id: string) {
  return applyFailure.value?.id === id ? applyFailure.value.message : null
}

function openPreview(id: string) {
  scrollTop = resultsElement.value?.scrollTop ?? 0
  previewId.value = id
}
async function returnToResults() {
  const previous = previewId.value
  previewId.value = null
  await nextTick()
  if (resultsElement.value) {
    resultsElement.value.scrollTop = scrollTop
    Array.from(resultsElement.value.querySelectorAll<HTMLElement>('[data-app-search-preview]'))
      .find(element => element.dataset.appSearchPreview === previous)
      ?.focus({ preventScroll: true })
  }
}
async function loadPreview(id: string) {
  const raw = results.value.find(item => item.id === id)?.raw
  if (!raw)
    throw new Error('字幕内容不可用，请重新搜索')
  return raw
}
async function apply(id: string) {
  const item = results.value.find(item => item.id === id)
  if (!item || subtitles.pending.value?.id === id || subtitles.current.value?.id === id)
    return
  applyFailure.value = null
  const revision = searchRevision
  const success = await subtitles.addSubtitle(item)
  if (!disposed && revision === searchRevision && !success && subtitles.failedSubtitle.value?.id === id) {
    applyFailure.value = { id, message: subtitles.loadError.value || '字幕暂时无法使用，请重试或选择其他字幕' }
  }
}

function retry(id: string) {
  // 错误恢复后重试入口会移除，先把焦点交回同一份字幕的稳定操作入口。
  Array.from(resultsElement.value?.querySelectorAll<HTMLElement>('[data-app-search-apply]') ?? [])
    .find(element => element.dataset.appSearchApply === id)
    ?.focus({ preventScroll: true })
  return apply(id)
}
</script>
