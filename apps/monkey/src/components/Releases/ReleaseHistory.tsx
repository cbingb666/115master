import type { Release } from './releases'
import { GM_info } from '$'
import { ActionRow, Button, FieldGroup, Tooltip } from '@115master/ui'
import { useMediaQuery } from '@vueuse/core'
import { defineComponent, nextTick, onMounted, onScopeDispose, ref, shallowRef, watchPostEffect } from 'vue'
import PKG from '@/../package.json'
import { ABOUT_RELEASES } from '@/components/Preferences/aboutLinks'
import { usePreferencesDialogState } from '@/components/Preferences/dialog'
import { I, Icon } from '@/icons'
import { ReleaseBody, releaseDate, sourceLink } from './ReleaseBody'
import { loadPreviewRelease, loadReleasePage, mergeReleases } from './releases'
import { isCurrentRelease, isPreviewRelease, isPreviewVersion, releaseLabel } from './version'

export const ReleaseHistory = defineComponent({
  name: 'ReleaseHistory',
  setup() {
    const desktop = useMediaQuery('(min-width: 640px)')
    const previous = usePreferencesDialogState().preferPreviousRelease.value
    const runningVersion = GM_info?.script?.version || PKG.version
    const previewChannel = isPreviewVersion(runningVersion)
    const container = shallowRef<HTMLElement>()
    const footer = shallowRef<HTMLElement>()
    const items = shallowRef<Release[]>([])
    const expanded = ref<number | null>()
    const status = ref<'idle' | 'loading' | 'retrying' | 'failed' | 'more' | 'moreFailed'>('idle')
    const refreshState = ref<'idle' | 'refresh' | 'stale' | 'done'>('idle')
    const nextPage = ref<number | null>(1)
    let listId: string | undefined
    let reset: ReturnType<typeof setTimeout>

    function scrollArea() {
      return desktop.value ? container.value?.parentElement : container.value?.closest<HTMLElement>('.ui-navigation-stack__content')
    }

    function expandDefault() {
      if (expanded.value !== undefined)
        return
      const index = items.value.findIndex(item => isCurrentRelease(item, runningVersion))
      if (index < 0)
        return
      const earlier = previous && items.value.slice(index + 1).find(item => !isPreviewRelease(item))
      if (earlier || !previous || !nextPage.value)
        expanded.value = (earlier || items.value[index]).id
    }

    async function load(refresh = false) {
      if (refreshState.value === 'refresh' || ['loading', 'retrying', 'more'].includes(status.value))
        return
      const page = refresh ? 1 : nextPage.value
      if (!page)
        return
      if (refresh) {
        clearTimeout(reset)
        refreshState.value = 'refresh'
      }
      else if (page === 1) {
        status.value = status.value === 'failed' ? 'retrying' : 'loading'
      }
      else {
        status.value = 'more'
      }

      try {
        const result = await loadReleasePage(page, refresh, listId)
        listId = result.listId
        const previewItem = page === 1 && previewChannel && !result.items.some(isPreviewRelease)
          ? await loadPreviewRelease(refresh)
          : undefined
        const incoming = previewItem ? [previewItem, ...result.items] : result.items
        items.value = mergeReleases(page === 1 ? [] : items.value, incoming)
        nextPage.value = result.more ? page + 1 : null
        if (refresh && expanded.value && !items.value.some(item => item.id === expanded.value))
          expanded.value = undefined
        expandDefault()
        status.value = 'idle'
        if (refresh) {
          refreshState.value = 'done'
          reset = setTimeout(() => refreshState.value = 'idle', 1500)
        }
      }
      catch {
        if (refresh)
          refreshState.value = 'stale'
        else
          status.value = page === 1 ? 'failed' : 'moreFailed'
      }
    }

    onMounted(() => {
      const pane = scrollArea()
      if (pane && desktop.value) {
        pane.scrollTop = 0
        pane.closest('.app-preferences-dialog')?.querySelector('[aria-current="page"]')?.scrollIntoView({ block: 'nearest' })
      }
      void load()
    })
    onScopeDispose(() => clearTimeout(reset))

    watchPostEffect((cleanup) => {
      if (!footer.value || !nextPage.value || status.value !== 'idle' || refreshState.value === 'refresh')
        return
      const observer = new IntersectionObserver(([entry]) => {
        if (entry.isIntersecting)
          void load()
      }, { root: scrollArea(), rootMargin: '0px 0px 64px' })
      observer.observe(footer.value)
      cleanup(() => observer.disconnect())
    })

    async function toggle(id: number, event: MouseEvent) {
      const row = event.currentTarget as HTMLElement
      const before = row.getBoundingClientRect().top
      expanded.value = expanded.value === id ? null : id
      await nextTick()
      const pane = scrollArea()
      if (!pane || !expanded.value)
        return
      const bounds = pane.getBoundingClientRect()
      const top = bounds.top + (desktop.value ? 16 : 92)
      const now = row.getBoundingClientRect().top
      if (now < top || before > bounds.bottom - 145 || now < before - 10)
        pane.scrollTop += now - top
    }

    function row(item: Release) {
      const open = expanded.value === item.id
      const id = `release-${item.id}`
      const label = releaseLabel(item)
      const isCurrent = isCurrentRelease(item, runningVersion)
      const currentBadge = isPreviewRelease(item) ? '当前通道' : '当前版本'
      return [
        <ActionRow
          key={item.id}
          label={label}
          aria-label={label}
          aria-expanded={open}
          aria-controls={open ? id : undefined}
          onClick={event => toggle(item.id, event)}
        >
          {{
            trailing: () => [
              isCurrent && <span class="badge badge-sm badge-primary badge-soft text-xs text-nowrap">{currentBadge}</span>,
              item.prerelease && <span class="badge badge-sm badge-soft text-xs text-nowrap">预发布</span>,
              releaseDate(item),
            ],
          }}
        </ActionRow>,
        open && (
          <article key={id} id={id} aria-label={`${label} 发布说明`} class="app-release-note">
            <ReleaseBody release={item} />
            <div class="mt-3">{sourceLink(item.html_url, '在 GitHub 查看原文')}</div>
          </article>
        ),
      ]
    }

    function actions() {
      const refreshing = refreshState.value === 'refresh'
      const done = refreshState.value === 'done'
      const stale = refreshState.value === 'stale'
      return [
        <span class="ui-text-muted text-xs" aria-live="polite">
          {refreshing ? '刷新中…' : done ? '已刷新' : stale ? '刷新失败，已保留上次内容' : ''}
        </span>,
        stale
          ? <Button variant="ghost" size="sm" class="pointer-coarse:h-11" onClick={() => load(true)}>重试</Button>
          : (
              <Tooltip content="刷新" placement="bottom">
                <Button
                  variant="ghost"
                  shape="circle"
                  size="sm"
                  class="ui-text-muted aria-disabled:opacity-50 pointer-coarse:size-11"
                  aria-label="刷新"
                  aria-disabled={refreshing || status.value === 'more'}
                  onClick={() => load(true)}
                >
                  <Icon name={done ? I.APPLY : I.RESTART} size="custom" class={['size-4.5', refreshing && 'motion-safe:animate-spin']} aria-hidden="true" />
                </Button>
              </Tooltip>
            ),
      ]
    }

    function end() {
      return (
        <div ref={footer} class="ui-text-muted mt-4 flex min-h-8 items-center justify-center gap-4 text-xs" aria-live="polite">
          {status.value === 'moreFailed'
            ? [
                <span>暂时无法加载更早版本</span>,
                <Button variant="ghost" size="sm" class="sm:rounded-lg" onClick={() => load()}>重试</Button>,
              ]
            : status.value === 'more' ? '正在加载更早版本…' : !nextPage.value ? `已显示全部 ${items.value.length} 个版本` : null}
        </div>
      )
    }

    return () => (
      <div ref={container} class="app-release-history">
        {['failed', 'loading', 'retrying'].includes(status.value)
          ? (
              <div class="flex min-h-[min(48dvh,26rem)] flex-col items-center justify-center gap-3 py-8 text-center text-sm" role="status">
                {status.value === 'loading'
                  ? '加载中…'
                  : [
                      <Icon name={I.STATUS_ERROR} size="lg" class="ui-text-muted" />,
                      <span>暂时无法加载发布日志</span>,
                      <div class="ui-text-muted text-sm">请稍后重试，或前往 GitHub 查看。</div>,
                      <div class="flex items-center gap-4">
                        <Button class="sm:rounded-lg" size="sm" variant="soft" disabled={status.value === 'retrying'} onClick={() => load()}>
                          {status.value === 'retrying' ? '加载中…' : '重试'}
                        </Button>
                        {sourceLink(ABOUT_RELEASES.href, 'GitHub Releases')}
                      </div>,
                    ]}
              </div>
            )
          : (
              <FieldGroup title={desktop.value ? '发布日志' : '所有版本'} label="发布版本">
                {{ actions, default: () => items.value.map(row), footer: end }}
              </FieldGroup>
            )}
      </div>
    )
  },
})
