<template>
  <SubtitlePreview
    v-if="previewId"
    :items="results"
    :preview-id="previewId"
    :current-id="subtitles.current.value?.id"
    :can-apply="true"
    :can-return="true"
    back-label="返回搜索结果"
    :apply-pending="subtitles.importing.value"
    :apply-error="applyError"
    :load="loadPreview"
    @update:preview-id="previewId = $event; applyError = null"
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
        <Button type="submit" size="sm" color="primary" variant="solid" :disabled="!keyword.trim() || (loading && keyword.trim() === searchedKeyword) || subtitles.importing.value">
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
      <p v-if="applyError" role="alert" class="text-error py-2 text-sm">
        {{ applyError }}
      </p>
      <template v-if="results.length">
        <ul class="space-y-3">
          <li v-for="item in results" :key="item.id" class="space-y-1 py-2">
            <p class="text-sm leading-5 font-medium [overflow-wrap:anywhere]">
              {{ item.label }}
            </p>
            <div class="flex flex-wrap items-center justify-between gap-2">
              <p class="ui-text-muted text-xs">
                {{ item.format.toUpperCase() }} · {{ subtitleSourceLabel(item.source) }}
              </p>
              <div class="ml-auto flex shrink-0 gap-1">
                <Button size="sm" shape="square" variant="ghost" title="查看内容" :aria-label="`查看 ${item.label}`" :data-app-search-preview="item.id" @click="openPreview(item.id)">
                  <Icon :name="I.DOCUMENT" size="sm" aria-hidden="true" />
                </Button>
                <Button size="sm" variant="ghost" color="primary" :aria-label="`使用 ${item.label}`" :disabled="subtitles.importing.value || subtitles.current.value?.id === item.id" @click="apply(item.id)">
                  {{ subtitles.pending.value?.id === item.id ? '正在启用…' : subtitles.current.value?.id === item.id ? '使用中' : '使用' }}
                </Button>
              </div>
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
import { nextTick, onMounted, onScopeDispose, shallowRef, useId, useTemplateRef } from 'vue'
import SubtitlePanelHeader from '@/components/SubtitlePanelHeader.vue'
import { SubtitlePreview } from '@/components/SubtitlePreview'
import { subtitleSourceLabel } from '@/components/SubtitlePreview/subtitleSourceLabel'
import { usePlayerContext } from '@/components/XPlayer/hooks/usePlayerProvide'
import { useSubtitleSearch } from '@/components/XPlayer/hooks/useSubtitleSearch'
import { I, Icon } from '@/icons'

const emit = defineEmits<{ back: [], close: [], applied: [] }>()
const { rootProps, subtitles } = usePlayerContext()
const { keyword, searchedKeyword, results, loading, stopped, error, failedSources, run: search, cancel } = useSubtitleSearch(() => rootProps.onSubtitleSearch, rootProps.subtitleSearchKeyword ?? '')
const id = useId()
const input = useTemplateRef<InputHandle>('input')
const resultsElement = useTemplateRef('resultsElement')
const previewId = shallowRef<string | null>(null)
const applyError = shallowRef<string | null>(null)
let scrollTop = 0
let disposed = false
onMounted(() => input.value?.focus())
onScopeDispose(() => disposed = true)

function run() {
  applyError.value = null
  return search()
}

function openPreview(id: string) {
  scrollTop = resultsElement.value?.scrollTop ?? 0
  applyError.value = null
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
  if (!item || subtitles.importing.value)
    return
  applyError.value = null
  const success = await subtitles.addSubtitle(item)
  if (disposed)
    return
  if (success)
    emit('applied')
  else
    applyError.value = subtitles.importError.value || '字幕暂时无法使用，请重试或选择其他字幕'
}
</script>
