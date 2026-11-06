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
      <label :for="`${id}-keyword`" class="block text-sm font-medium">字幕关键词</label>
      <div class="flex items-center gap-2">
        <Input :id="`${id}-keyword`" ref="input" v-model="keyword" size="sm" placeholder="输入片名、剧集或编号" autocomplete="off" :maxlength="200" :aria-describedby="`${id}-hint`" class="app-field-soft min-w-0 flex-1" />
        <Button type="submit" size="sm" color="primary" variant="solid" :disabled="!keyword.trim() || (loading && keyword.trim() === searchedKeyword)">
          搜索
        </Button>
      </div>
      <p :id="`${id}-hint`" class="ui-text-muted text-xs leading-5">
        来源：迅雷、Subtitle Cat
      </p>
    </form>
    <div ref="resultsElement" :class="scrollbar('sm')" class="min-h-0 flex-1 overflow-auto overscroll-contain px-4 pb-4">
      <div v-if="loading" role="status" class="ui-text-muted flex items-center justify-between gap-2 py-3 text-sm">
        <span class="flex items-center gap-2"><span class="loading loading-spinner loading-sm" aria-hidden="true" />正在搜索…</span>
        <Button size="sm" variant="ghost" @click="cancel">
          停止搜索
        </Button>
      </div>
      <p v-else-if="stopped" role="status" class="ui-text-muted py-3 text-sm">
        搜索已停止
      </p>
      <p v-if="results.length" role="status" class="ui-text-muted py-2 text-xs break-words">
        “{{ searchedKeyword }}” · {{ results.length }} 份字幕
      </p>
      <p v-if="!loading && (error || failedSources.length)" :role="results.length ? 'status' : 'alert'" class="ui-text-muted leading-5" :class="results.length ? 'pb-2 text-xs' : 'py-4 text-sm'">
        {{ error || `${failedSources.join('、')} 暂时不可用` }}
      </p>
      <template v-if="results.length">
        <ul class="flex flex-col gap-1">
          <li v-for="(item, index) in results" :key="item.id" class="x-player-subtitle-row flex flex-wrap items-center gap-1 rounded-lg transition-colors" :data-selected="subtitles.current.value?.id === item.id">
            <Button
              variant="ghost"
              size="sm"
              class="x-player-subtitle-select h-auto min-h-14 min-w-0 flex-1 justify-start gap-2 rounded-lg border-0 px-2 py-3 text-left"
              :aria-label="`使用 ${item.label}`"
              :data-app-search-apply="item.id"
              :aria-pressed="subtitles.current.value?.id === item.id"
              :aria-busy="subtitles.pending.value?.id === item.id"
              :aria-disabled="subtitles.pending.value?.id === item.id || subtitles.current.value?.id === item.id"
              @click="apply(item.id)"
            >
              <span aria-hidden="true" class="flex size-5 shrink-0 items-center justify-center">
                <span v-if="subtitles.pending.value?.id === item.id" class="loading loading-spinner text-primary size-4" />
                <Icon v-else-if="subtitles.current.value?.id === item.id" :name="I.CHECK" size="sm" class="text-primary" />
                <Icon v-else :name="I.SUBTITLES" size="sm" class="ui-text-muted" />
              </span>
              <SubtitleDisplay
                :label="item.label"
                :format="item.format"
                :source="item.source"
                :subtitle-index="index + 1"
                :total="results.length"
                :selected="subtitles.current.value?.id === item.id"
                :pending="subtitles.pending.value?.id === item.id"
              />
            </Button>
            <Button size="sm" shape="square" variant="ghost" class="mr-1 shrink-0" title="查看内容" :aria-label="`查看 ${item.label}`" :data-app-search-preview="item.id" @click="openPreview(item.id)">
              <Icon :name="I.DOCUMENT" size="sm" aria-hidden="true" />
            </Button>
            <div v-if="subtitleError(item.id)" class="w-full space-y-1 px-2 pb-2">
              <p role="alert" class="text-error text-xs [overflow-wrap:anywhere]">
                {{ subtitleError(item.id) }}
              </p>
              <Button size="sm" variant="ghost" :aria-label="`重试使用 ${item.label}`" @click="retry(item.id)">
                重试使用
              </Button>
            </div>
          </li>
        </ul>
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
</template>

<script setup lang="ts">
import type { InputHandle } from '@115master/ui'
import { Button, Empty, Input, scrollbar } from '@115master/ui'
import { nextTick, onBeforeUnmount, onMounted, shallowRef, useId, useTemplateRef } from 'vue'
import SubtitlePanelHeader from '@/components/SubtitlePanelHeader.vue'
import { SubtitlePreview } from '@/components/SubtitlePreview'
import SubtitleDisplay from '@/components/XPlayer/components/SubtitleDisplay.vue'
import { usePlayerContext } from '@/components/XPlayer/hooks/usePlayerProvide'
import { I, Icon } from '@/icons'

defineEmits<{ back: [], close: [] }>()
const { subtitles, subtitleSearch } = usePlayerContext()
const { keyword, searchedKeyword, results, loading, stopped, error, failedSources, run: search, cancel } = subtitleSearch
const id = useId()
const input = useTemplateRef<InputHandle>('input')
const resultsElement = useTemplateRef('resultsElement')
const previewId = shallowRef<string | null>(null)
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

function run() {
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
