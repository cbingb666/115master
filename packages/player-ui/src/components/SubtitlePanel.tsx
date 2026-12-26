import type { DrawerHeaderButtonHandle, PanelScrollAreaHandle } from '@115master/ui'
import type { Subtitle } from '../types'
import type { SubtitleImportHandle } from './Controls/SubtitleImport'
import type { SubtitleSettingsHandle } from './Controls/SubtitleSettings'
import type { SubtitlePreviewHandle } from './SubtitlePreview/SubtitlePreview'
import { Button, DrawerBackButton, DrawerCloseButton, DrawerHeader, DrawerHeaderEnd, DrawerHeaderStart, DrawerTitle, FileName, NavigationStack, PanelFooter, PanelScrollArea, Switch } from '@115master/ui'
import { computed, defineComponent, nextTick, onMounted, onScopeDispose, shallowRef } from 'vue'
import { EVENTS } from '../events'
import { usePlayerContext } from '../hooks/usePlayerProvide'
import { I, Icon } from '../icons'
import SubtitleAdjustments from './Controls/SubtitleAdjustments'
import SubtitleImport from './Controls/SubtitleImport'
import SubtitleSearch from './Controls/SubtitleSearch'
import SubtitleSettings from './Controls/SubtitleSettings'
import SubtitleSourceWarning from './Controls/SubtitleSourceWarning'
import { SubtitlePreview } from './SubtitlePreview/SubtitlePreview'

export default defineComponent({
  setup() {
    const ctx = usePlayerContext()
    const { subtitles, playerCore } = ctx
    const viewport = shallowRef<PanelScrollAreaHandle>()
    const content = computed(() => viewport.value?.element)
    const settings = shallowRef<SubtitleSettingsHandle | null>(null)
    const closeButton = shallowRef<DrawerHeaderButtonHandle | null>(null)
    const optionsButton = shallowRef<InstanceType<typeof Button> | null>(null)
    const previewOptionsButton = shallowRef<InstanceType<typeof Button> | null>(null)
    const preview = shallowRef<SubtitlePreviewHandle | null>(null)
    let previewView: ReturnType<SubtitlePreviewHandle['captureView']> | undefined
    const importActions = shallowRef<SubtitleImportHandle | null>(null)
    const selectionRetry = shallowRef<InstanceType<typeof Button> | null>(null)
    const page = shallowRef<'list' | 'adjust' | 'search'>('list')
    const previewVisible = computed(() => !!subtitles.previewed.value && page.value !== 'adjust')
    const navigationPage = computed(() => previewVisible.value ? 'preview' : page.value === 'list' ? 'main' : page.value)
    const pageTitle = computed(() => ({ list: '字幕', adjust: '字幕设置', search: '在线搜索' }[page.value]))
    const centerEmptyState = computed(() => page.value === 'list' && !subtitles.hasSubtitles.value && !subtitles.loading.value && subtitles.ready.value && !subtitles.pending.value)
    const failedSources = computed(() => ctx.rootProps.subtitlesFailedSources?.value ?? [])
    const retryLabel = computed(() => failedSources.value.length ? '重试查找' : '重新查找')
    const canRetrySearch = computed(() => !!ctx.rootProps.onSubtitleRetry && subtitles.ready.value && !subtitles.loading.value)
    const picking = shallowRef(false)
    const pickError = shallowRef<string | null>(null)
    let composing = false
    let importRevision = 0
    let listScrollTop = 0
    let previewReturn: { id: string, scrollTop: number } | undefined
    const seekDisabled = computed(() => {
      const core = playerCore.value
      return !core?.canplay || !Number.isFinite(core.duration) || core.duration <= 0 || subtitles.previewSeeking.value
    })

    function focusClose() {
      closeButton.value?.focus({ preventScroll: true })
    }

    onMounted(focusClose)

    function previewSubtitle(subtitle: Subtitle, scrollTop: number) {
      previewView = undefined
      previewReturn = { id: subtitle.id, scrollTop }
      subtitles.openPreview(subtitle)
    }

    async function showList() {
      previewView = undefined
      page.value = 'list'
      await nextTick()
      if (previewReturn)
        settings.value?.restore(previewReturn)
      else
        focusClose()
      previewReturn = undefined
    }

    async function navigate(destination: 'search' | 'adjust') {
      if (previewVisible.value)
        previewView = preview.value?.captureView()
      else
        listScrollTop = content.value?.scrollTop ?? 0
      page.value = destination
      await nextTick()
      if (page.value === destination) {
        content.value?.scrollTo({ top: 0, behavior: 'instant' })
        content.value?.focus({ preventScroll: true })
      }
    }

    async function retrySearch() {
      if (!canRetrySearch.value)
        return
      ctx.rootProps.onSubtitleRetry?.()
      await nextTick()
      /** 查找开始后入口会隐藏，让键盘焦点留在当前任务内。 */
      if (subtitles.panelOpen.value && page.value === 'list' && !subtitles.previewed.value)
        content.value?.focus({ preventScroll: true })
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
      const origin = page.value
      page.value = 'list'
      await nextTick()
      if (page.value !== 'list')
        return
      if (origin === 'adjust' && subtitles.previewed.value) {
        await nextTick()
        previewOptionsButton.value?.$el.focus({ preventScroll: true })
        return
      }
      content.value?.scrollTo({ top: listScrollTop, behavior: 'instant' })
      if (origin === 'adjust')
        optionsButton.value?.$el.focus({ preventScroll: true })
      else
        importActions.value?.focus('search')
    }

    async function finishImport(revision: number, success: boolean, source: 'local' | 'external') {
      if (revision !== importRevision || page.value !== 'list' || !subtitles.panelOpen.value)
        return
      await nextTick()
      if (success) {
        const selected = content.value?.querySelector<HTMLElement>('[aria-pressed="true"]')
        selected?.scrollIntoView({ block: 'nearest' })
        selected?.focus({ preventScroll: true })
      }
      else {
        importActions.value?.focus(source)
      }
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
          await finishImport(revision, success, 'external')
        }
      }
    }

    async function showCurrentTimeline() {
      previewView = undefined
      page.value = 'list'
      await nextTick()
      await preview.value?.showCurrentTimeline()
    }

    ctx.eventMitt.on(EVENTS.OPEN_CURRENT_SUBTITLE_TIMELINE, showCurrentTimeline)
    ctx.eventMitt.on(EVENTS.OPEN_SUBTITLE_SETTINGS, showList)
    onScopeDispose(() => {
      importRevision++
      ctx.eventMitt.off(EVENTS.OPEN_SUBTITLE_SETTINGS, showList)
      ctx.eventMitt.off(EVENTS.OPEN_CURRENT_SUBTITLE_TIMELINE, showCurrentTimeline)
    })
    return () => (
      <aside
        aria-label={previewVisible.value ? '字幕预览' : '字幕'}
        class="flex h-full min-h-0 w-full flex-col overflow-hidden"
        onCompositionstartCapture={() => { composing = true }}
        onCompositionendCapture={() => { composing = false }}
        onKeydown={(event) => {
          if (event.key === 'Escape') {
            event.stopPropagation()
            if (event.isComposing || composing || event.keyCode === 229)
              return
            event.preventDefault()
            subtitles.closePanel()
          }
        }}
        onKeyup={(event) => {
          if (event.key === 'Escape')
            event.stopPropagation()
        }}
      >
        <NavigationStack size="sm" contentLayout="page" fill showHeader={false} title={previewVisible.value ? '字幕内容' : pageTitle.value} pageKey={navigationPage.value} depth={navigationPage.value === 'main' ? 0 : page.value === 'adjust' && subtitles.previewed.value ? 2 : 1} closeLabel="关闭字幕面板" class="min-h-0 w-full">
          {previewVisible.value && subtitles.previewed.value
            ? (
                <SubtitlePreview shortcutBindings={ctx.rootProps.subtitlePreviewBindings} decodeSubtitleText={ctx.rootProps.decodeSubtitleText} subtitleSourceLabel={ctx.rootProps.subtitleSourceLabel} ref={preview} {...{ 'role': 'presentation', 'aria-label': undefined }} items={subtitles.list.value} previewId={subtitles.previewed.value.id} currentId={subtitles.current.value?.id} currentTime={playerCore.value?.canplay ? playerCore.value.currentTime - subtitles.getDelay(subtitles.previewed.value.id) : undefined} playing={Boolean(playerCore.value?.canplay && !playerCore.value.paused && !playerCore.value.isLoading)} playbackRate={playerCore.value?.playbackRate ?? 1} canApply canSeek canReturn seekDisabled={seekDisabled.value} applyPending={subtitles.pending.value?.id === subtitles.previewed.value.id} applyError={subtitles.failedSubtitle.value?.id === subtitles.previewed.value.id ? subtitles.loadError.value : null} load={subtitles.loadPreview} initialView={previewView} onBack={() => ctx.eventMitt.emit(EVENTS.OPEN_SUBTITLE_SETTINGS, undefined)} onClose={subtitles.closePanel} onApply={subtitles.applyPreview} onSeek={subtitles.seekPreview} v-slots={{ actions: () => <Button ref={previewOptionsButton} size="sm" shape="square" variant="ghost" class="ui-text-muted shrink-0" aria-label="设置" title="设置" onClick={() => navigate('adjust')}><Icon name={I.SETTINGS} size="sm" aria-hidden="true" /></Button> }} />
              )
            : page.value === 'search'
              ? <SubtitleSearch onBack={back} onClose={subtitles.closePanel} />
              : (
                  <div class="flex h-full min-h-0 flex-col">
                    <DrawerHeader>
                      <DrawerHeaderStart>
                        {page.value === 'adjust' && <DrawerBackButton label={subtitles.previewed.value ? '返回字幕内容' : '返回字幕列表'} onClick={back} />}
                        <DrawerTitle title={pageTitle.value}>{pageTitle.value}</DrawerTitle>
                        {page.value === 'list' && (
                          <>
                            {subtitles.hasSubtitles.value || subtitles.current.value || subtitles.pending.value
                              ? (
                                  <>
                                    <span role="status" aria-label="字幕显示状态" class="sr-only">{subtitles.current.value ? '已开启' : subtitles.pending.value ? '正在开启…' : '已关闭'}</span>
                                    <Switch size="sm" aria-label="显示字幕" title="显示字幕" modelValue={!!subtitles.current.value || !!subtitles.pending.value} aria-busy={!subtitles.current.value && !!subtitles.pending.value} onChange={() => subtitles.current.value || subtitles.pending.value ? subtitles.change(null) : subtitles.toggleEnabled()} />
                                  </>
                                )
                              : null}
                            {canRetrySearch.value && <Button size="sm" shape="square" variant="ghost" class="shrink-0" aria-label={retryLabel.value} title={retryLabel.value} onClick={retrySearch}><Icon name={I.RESTART} size="sm" aria-hidden="true" /></Button>}
                            {failedSources.value.length > 0 && <SubtitleSourceWarning sources={failedSources.value} />}
                          </>
                        )}
                      </DrawerHeaderStart>
                      <DrawerHeaderEnd>
                        {page.value === 'list' && <Button ref={optionsButton} size="sm" shape="square" variant="ghost" class="ui-text-muted shrink-0" aria-label="设置" title="设置" onClick={() => navigate('adjust')}><Icon name={I.SETTINGS} size="sm" aria-hidden="true" /></Button>}
                        <DrawerCloseButton ref={closeButton} label="关闭字幕面板" onClick={subtitles.closePanel} />
                      </DrawerHeaderEnd>
                    </DrawerHeader>
                    {subtitles.loadError.value && !subtitles.importError.value && !(page.value === 'list' && subtitles.failedSubtitle.value && subtitles.unavailableReason(subtitles.failedSubtitle.value))
                      ? (
                          <div role="alert" class="text-error mx-4 my-2 space-y-2 text-sm [overflow-wrap:anywhere]">
                            <p class="max-h-24 overflow-y-auto"><FileName name={subtitles.failedSubtitle.value?.label ?? ''} lines={0} title={false} /></p>
                            <p>{subtitles.loadError.value}</p>
                            {subtitles.current.value
                              ? (
                                  <p class="ui-text-muted flex min-w-0 items-start gap-1 text-xs" title={`仍在使用 ${subtitles.current.value.label}`}>
                                    <span class="shrink-0">仍在使用</span>
                                    <FileName name={subtitles.current.value.label} lines={2} title={false} />
                                  </p>
                                )
                              : null}
                            <Button ref={selectionRetry} size="sm" variant="ghost" aria-disabled={!!subtitles.pending.value} onClick={() => !subtitles.pending.value && retrySelection()}>重试启用</Button>
                          </div>
                        )
                      : null}
                    <div class="relative isolate flex min-h-0 flex-1 flex-col">
                      <NavigationStack size="sm" contentLayout="page" fill showHeader={false} title={pageTitle.value} pageKey={page.value} closeLabel="关闭字幕面板" class="min-h-0 w-full">
                        <PanelScrollArea ref={viewport} inset="none" tabindex={-1} role="region" aria-label={pageTitle.value} class="h-full outline-none">
                          <div
                            class={[
                              'ui-panel-gutter ui-panel--compact min-h-full pt-(--ui-panel-inset-compact) pb-[max(var(--ui-panel-inset-compact),env(safe-area-inset-bottom))]',
                              centerEmptyState.value && 'grid content-center',
                            ]}
                            data-app-subtitle-empty={centerEmptyState.value ? '' : undefined}
                          >
                            {page.value === 'list' ? <div class="py-1"><SubtitleSettings ref={settings} onPreview={previewSubtitle} /></div> : <SubtitleAdjustments />}
                          </div>
                        </PanelScrollArea>
                      </NavigationStack>
                    </div>
                    {page.value === 'list' && (
                      <PanelFooter density="compact">
                        <SubtitleImport
                          ref={importActions}
                          class="w-full"
                          busy={subtitles.importing.value}
                          picking={picking.value}
                          error={pickError.value || subtitles.importError.value}
                          canPick={!!ctx.rootProps.onSubtitlePick}
                          pickLabel={ctx.rootProps.subtitlePickLabel}
                          pickAriaLabel={ctx.rootProps.subtitlePickAriaLabel}
                          canSearch={!!ctx.rootProps.onSubtitleSearch}
                          onSearch={() => navigate('search')}
                          onLocal={importLocal}
                          onPick={pickSubtitle}
                        />
                      </PanelFooter>
                    )}
                  </div>
                )}
        </NavigationStack>
      </aside>
    )
  },
})
