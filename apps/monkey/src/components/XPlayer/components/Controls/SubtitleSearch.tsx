import type { InputHandle } from '@115master/ui'
import { Button, Empty, Input, Progress, scrollbar } from '@115master/ui'
import { computed, defineComponent, nextTick, onBeforeUnmount, onMounted, shallowRef, useId, useTemplateRef, watch, withModifiers } from 'vue'
import MediaPanelHeader from '@/components/MediaPanelHeader'
import { SubtitlePreview } from '@/components/SubtitlePreview'
import SubtitleDisplay from '@/components/XPlayer/components/SubtitleDisplay'
import { usePlayerContext } from '@/components/XPlayer/hooks/usePlayerProvide'
import { I, Icon } from '@/icons'
import SubtitleSourceWarning from './SubtitleSourceWarning'
import SubtitleUnavailableWarning from './SubtitleUnavailableWarning'
import { useSubtitleVirtualList } from './useSubtitleVirtualList'

export default defineComponent({
  name: 'SubtitleSearch',

  emits: {
    back: () => true,
    close: () => true,
  },

  setup(_props, { emit }) {
    const { subtitles, subtitleSearch, playerCore } = usePlayerContext()
    const { keyword, searchedKeyword, results, loading, stopped, error, failedSources, run: search, cancel } = subtitleSearch
    const id = useId()
    const input = useTemplateRef<InputHandle>('input')
    const searchPanel = useTemplateRef<HTMLDivElement>('searchPanel')
    const resultsElement = useTemplateRef<HTMLDivElement>('resultsElement')
    const resultList = useTemplateRef<HTMLUListElement>('resultList')
    const { virtualizer, margin, focused, measure, updateMargin, onFocusIn, onFocusOut, onKeydown } = useSubtitleVirtualList(results, resultsElement, resultList, item => item.id)
    const visibleItems = computed(() => virtualizer.value.getVirtualItems().map(row => ({ row, item: results.value[row.index]! })))
    const previewId = shallowRef<string | null>(null)
    const seekDisabled = computed(() => {
      const core = playerCore.value
      return !core?.canplay || !Number.isFinite(core.duration) || core.duration <= 0 || subtitles.previewSeeking.value
    })
    const initialSearch = shallowRef(!searchedKeyword.value)
    const applyFailure = shallowRef<{ id: string, message: string } | null>(null)
    let scrollTop = subtitleSearch.scrollTop.value
    let pendingRestore: { top: number } | undefined = { top: scrollTop }
    let disposed = false
    let searchRevision = 0
    watch([loading, stopped, error, failedSources], () => void nextTick(updateMargin))
    watch([resultsElement, resultList, () => virtualizer.value.getTotalSize(), () => virtualizer.value.scrollRect?.height, loading], ([element, track, height, viewport]) => {
      if (!pendingRestore || !element || !track || !height || !viewport || (loading.value && initialSearch.value))
        return
      const restore = pendingRestore
      pendingRestore = undefined
      updateMargin()
      element.scrollTop = restore.top
    }, { flush: 'post' })
    onMounted(() => input.value?.focus({ preventScroll: true }))
    onBeforeUnmount(() => {
      disposed = true
      previewId.value = null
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
      const id = previewId.value
      pendingRestore = { top: scrollTop }
      const index = results.value.findIndex(item => item.id === id)
      if (index >= 0)
        focused.value = index
      previewId.value = null
      for (let frame = 0; frame < 30; frame++) {
        await nextTick()
        if (disposed || previewId.value)
          return
        if (document.activeElement && searchPanel.value?.contains(document.activeElement))
          return
        const target = [...resultsElement.value?.querySelectorAll<HTMLElement>('[data-app-search-preview]') ?? []]
          .find(button => button.dataset.appSearchPreview === id)
        if (target && virtualizer.value.scrollRect?.height) {
          await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
          if (!disposed && !previewId.value && target.isConnected && (!document.activeElement || !searchPanel.value?.contains(document.activeElement))) {
            target.focus({ preventScroll: true })
            return
          }
        }
        await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
      }
    }

    async function loadPreview(id: string) {
      const raw = results.value.find(item => item.id === id)?.raw
      if (!raw)
        throw new Error('字幕内容不可用，请重新搜索')
      return raw
    }
    async function seek(time: number) {
      const id = previewId.value
      const item = results.value.find(result => result.id === id)
      if (!item)
        return
      applyFailure.value = null
      const revision = searchRevision
      await subtitles.seekPreview(time, { subtitle: item, isCurrent: () => !disposed && previewId.value === id && results.value.includes(item) && revision === searchRevision })
      if (!disposed && revision === searchRevision && subtitles.failedSubtitle.value?.id === id && subtitles.loadError.value)
        applyFailure.value = { id, message: subtitles.loadError.value }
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
        if (subtitles.unavailableReason(item)) {
          await nextTick()
          ;[...resultsElement.value?.querySelectorAll<HTMLButtonElement>('button[aria-haspopup="dialog"]') ?? []]
            .find(button => button.getAttribute('aria-label') === `查看 ${item.label} 不可用原因`)
            ?.focus({ preventScroll: true })
        }
      }
    }

    function retry(id: string) {
      // 错误恢复后重试入口会移除，先把焦点交回同一份字幕的稳定操作入口。
      Array.from(resultsElement.value?.querySelectorAll<HTMLElement>('[data-app-search-apply]') ?? [])
        .find(element => element.dataset.appSearchApply === id)
        ?.focus({ preventScroll: true })
      return apply(id)
    }

    return () => {
      const preview = previewId.value
      if (preview) {
        return (
          <SubtitlePreview
            items={results.value}
            previewId={preview}
            currentId={subtitles.current.value?.id}
            currentTime={playerCore.value?.canplay ? playerCore.value.currentTime - subtitles.getDelay(preview) : undefined}
            playing={Boolean(playerCore.value?.canplay && !playerCore.value.paused && !playerCore.value.isLoading)}
            playbackRate={playerCore.value?.playbackRate ?? 1}
            canApply={true}
            canSeek={true}
            canReturn={true}
            seekDisabled={seekDisabled.value}
            backLabel="返回搜索结果"
            applyPending={subtitles.pending.value?.id === preview}
            applyError={subtitleError(preview)}
            load={loadPreview}
            onBack={returnToResults}
            onClose={() => emit('close')}
            onApply={apply}
            onSeek={seek}
          />
        )
      }

      return (
        <div ref="searchPanel" class="flex h-full min-h-0 flex-col">
          <MediaPanelHeader
            title="在线搜索"
            closeLabel="关闭字幕面板"
            backLabel="返回字幕列表"
            canReturn
            onBack={() => emit('back')}
            onClose={() => emit('close')}
          />
          <form
            class="shrink-0 space-y-2 px-4 pt-4 pb-3"
            onSubmit={withModifiers(() => run(), ['prevent'])}
          >
            <div class="flex items-center gap-2">
              <Input
                id={`${id}-keyword`}
                ref="input"
                modelValue={keyword.value}
                onUpdate:modelValue={value => keyword.value = String(value)}
                size="sm"
                aria-label="字幕关键词"
                placeholder="输入片名、剧集或编号"
                autocomplete="off"
                maxlength={200}
                aria-describedby={`${id}-hint`}
                class="app-field-soft min-w-0 flex-1"
                v-slots={{
                  ...(keyword.value && {
                    suffix: () => (
                      <Button
                        type="button"
                        variant="ghost"
                        size="xs"
                        shape="square"
                        class="ui-text-muted hover:bg-base-content/10 hover:text-base-content active:bg-base-content/15 border-0"
                        aria-label="清空搜索"
                        title="清空搜索"
                        onClick={clearKeyword}
                      >
                        <Icon
                          name={I.CLOSE}
                          size="xs"
                          aria-hidden="true"
                        />
                      </Button>
                    ),
                  }),
                }}
              />
              <Button
                type="submit"
                size="sm"
                color="primary"
                variant="solid"
                disabled={!keyword.value.trim() || (loading.value && keyword.value.trim() === searchedKeyword.value)}
              >
                搜索
              </Button>
            </div>
            <div class="flex min-h-8 items-center justify-between gap-2">
              <p id={`${id}-hint`} class="ui-text-muted text-xs leading-5">来源：迅雷、Subtitle Cat</p>
              <div class="flex items-center gap-1">
                {failedSources.value.length
                  ? (
                      <SubtitleSourceWarning sources={failedSources.value} />
                    )
                  : null}
                {loading.value && (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={cancel}
                  >
                    停止搜索
                  </Button>
                )}
              </div>
            </div>
          </form>
          <div class="relative isolate flex min-h-0 flex-1 flex-col">
            <Progress active={loading.value} placement="container" />
            <div ref="resultsElement" class={[scrollbar('sm'), 'min-h-0 flex-1 overflow-auto overscroll-x-contain overscroll-y-none px-4 pb-4']}>
              {loading.value && initialSearch.value
                ? (
                    <div
                      role="status"
                      class="ui-text-muted flex min-h-full flex-col items-center justify-center gap-3 text-sm"
                    >
                      <span class="loading loading-spinner size-6" aria-hidden="true" />
                      <span>正在搜索…</span>
                    </div>
                  )
                : (
                    loading.value
                      ? (
                          <span
                            role="status"
                            aria-label="正在搜索"
                            class="sr-only"
                          />
                        )
                      : (
                          stopped.value
                            ? (
                                <p role="status" class="ui-text-muted py-3 text-sm">搜索已停止</p>
                              )
                            : null
                        )
                  )}
              {!loading.value && (error.value || (failedSources.value.length > 0 && !results.value.length)) && (
                <p role="alert" class="ui-text-muted py-4 text-sm leading-5">{error.value || '暂时无法获取字幕，请重试'}</p>
              )}
              {results.value.length
                ? (
                    <>
                      <ul
                        ref="resultList"
                        class="relative -mx-4"
                        style={{ height: `${virtualizer.value.getTotalSize()}px` }}
                        onFocusin={onFocusIn}
                        onFocusout={onFocusOut}
                        onKeydown={onKeydown}
                      >
                        {visibleItems.value.map(({ row, item }) => (
                          <li
                            key={String(row.key)}
                            ref={measure}
                            data-index={row.index}
                            aria-posinset={row.index + 1}
                            aria-setsize={results.value.length}
                            style={{ transform: `translateY(${row.start - margin.value}px)` }}
                            class={['x-player-subtitle-row absolute top-0 left-0 grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-1 pr-4', subtitles.current.value?.id === item.id ? 'bg-primary/15 hover:bg-primary/20' : 'hover:bg-base-content/5 dark:hover:bg-base-content/10', row.index % 2 === 1 && subtitles.current.value?.id !== item.id && 'bg-base-content/[0.03]']}
                            data-selected={subtitles.current.value?.id === item.id}
                          >
                            <SubtitleDisplay
                              label={item.label}
                              format={item.format}
                              source={item.source}
                              selected={subtitles.current.value?.id === item.id}
                              previewType="search"
                              previewId={item.id}
                              onPreview={() => openPreview(item.id)}
                              v-slots={{
                                'meta-action': () => (
                                  (subtitles.unavailableReason(item) && (
                                    <SubtitleUnavailableWarning label={item.label} message={subtitles.unavailableReason(item)!} />
                                  ))
                                ),
                              }}
                            />
                            {!subtitles.unavailableReason(item) && (
                              <Button
                                size="sm"
                                color="primary"
                                variant="solid"
                                class="x-player-subtitle-use shrink-0 rounded-full"
                                aria-label={`使用 ${item.label}`}
                                data-app-search-apply={item.id}
                                aria-pressed={subtitles.current.value?.id === item.id}
                                aria-busy={subtitles.pending.value?.id === item.id}
                                aria-disabled={subtitles.pending.value?.id === item.id || subtitles.current.value?.id === item.id}
                                onClick={() => apply(item.id)}
                              >
                                {subtitles.current.value?.id === item.id ? '使用中' : '使用'}
                              </Button>
                            )}
                            {subtitleError(item.id) && !subtitles.unavailableReason(item) && (
                              <div class="col-span-full space-y-1 px-2 pb-2">
                                <p role="alert" class="text-error text-xs [overflow-wrap:anywhere]">{subtitleError(item.id)}</p>
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  aria-label={`重试使用 ${item.label}`}
                                  onClick={() => retry(item.id)}
                                >
                                  重试使用
                                </Button>
                              </div>
                            )}
                          </li>
                        ))}
                      </ul>
                      <div class="divider ui-text-muted text-xs">
                        {'共 '}
                        {results.value.length}
                        {' '}
                        份字幕
                      </div>
                    </>
                  )
                : (
                    !loading.value && searchedKeyword.value && !stopped.value && !error.value && !failedSources.value.length
                      ? (
                          <Empty
                            description="未找到相关字幕"
                            size="sm"
                            class="py-10"
                            {...{ role: 'status' }}
                            v-slots={{
                              default: () => (
                                <p class="ui-text-muted mt-2 text-xs">试试其他关键词</p>
                              ),
                              icon: () => (
                                <Icon name={I.SEARCH} aria-hidden="true" />
                              ),
                            }}
                          />
                        )
                      : null
                  )}
            </div>
          </div>
        </div>
      )
    }
  },
})
