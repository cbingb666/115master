import type { Ref } from 'vue'
import { issueCounts } from '@115master/media-library'
import { isUnresolvedShortcut } from '@115master/shared/shortcuts'
import { useEventListener, useMediaQuery } from '@vueuse/core'
import { computed, nextTick, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { useMediaLibraryStore } from '@/mediaLibrary'
import './matchProgress.css'

export function useMatchProgress(trigger: Ref<HTMLButtonElement | undefined>, menuOpen: Ref<boolean>) {
  const data = useMediaLibraryStore()
  const router = useRouter()
  const narrow = useMediaQuery('(width < 600px)')
  const windowRef = ref<HTMLElement>()
  const mode = ref<'closed' | 'brief' | 'open'>('closed')
  const retrying = ref(false)
  const interrupted = computed(() => Boolean(data.snapshot.error || data.snapshot.backgroundPaused))
  const issues = computed(() => issueCounts(data.snapshot.counts).total)
  const running = computed(() => data.displayState === 'building')
  const available = computed(() => running.value || interrupted.value || issues.value > 0)
  const title = computed(() => {
    if (interrupted.value)
      return '匹配已中断'
    if (running.value)
      return '正在匹配'
    const counts = data.snapshot.counts
    const { automatic } = issueCounts(counts)
    if (automatic)
      return `有 ${issues.value} 个视频待处理`
    const failed = counts.failed
    const unmatched = counts.unmatched - (counts.ignored ?? 0)
    if (unmatched && failed)
      return `有 ${issues.value} 个视频待处理`
    if (failed)
      return `有 ${failed} 部匹配失败`
    return unmatched ? `有 ${unmatched} 部未匹配` : '匹配完成'
  })
  const amount = computed(() => {
    const { totalKnown, progressTotal, counts, indexPhase } = data.snapshot
    const total = totalKnown && indexPhase !== 'scanning_full' && (progressTotal ?? counts.presentFiles)
    return total ? `${counts.processed} / ${total}` : String(counts.processed)
  })

  function close(restore = false) {
    mode.value = 'closed'
    if (restore)
      trigger.value?.focus({ preventScroll: true })
  }

  function expand() {
    if (data.matchingRun)
      data.matchingRun.offered = true
    mode.value = 'open'
    void nextTick(() => windowRef.value?.focus({ preventScroll: true }))
  }

  watch(() => data.snapshot.uid, () => close())
  watch(() => data.matchingRun, (run, _, cleanup) => {
    if (!run || run.offered)
      return
    const timer = setTimeout(() => {
      run.offered = true
      if (!narrow.value && !menuOpen.value && !data.panelOpen && mode.value === 'closed' && !document.querySelector('dialog[open]'))
        mode.value = 'brief'
    }, Math.max(0, run.startedAt + 500 - Date.now()))
    cleanup(() => clearTimeout(timer))
  }, { immediate: true })

  watch([mode, running, available, narrow, menuOpen, () => data.panelOpen], ([current, active, hasStatus, small, menu, panel], _, cleanup) => {
    if (current === 'closed')
      return
    if (menu || panel || (current === 'brief' && (!active || small))) {
      close()
      return
    }
    if (current === 'brief' || !hasStatus) {
      const timer = setTimeout(() => close(windowRef.value?.contains(document.activeElement)), current === 'brief' ? 3000 : 2000)
      cleanup(() => clearTimeout(timer))
    }
  })
  useEventListener(document, 'pointerdown', (event) => {
    if (mode.value !== 'closed' && !windowRef.value?.contains(event.target as Node))
      close()
  }, true)
  useEventListener(document, 'keydown', (event) => {
    if (event.key === 'Escape' && mode.value !== 'closed' && !event.defaultPrevented && !isUnresolvedShortcut(event)) {
      event.preventDefault()
      close(true)
    }
  })

  function manage() {
    close()
    data.returnFocusTarget = trigger.value ?? null
    void router.push({ query: { ...router.currentRoute.value.query, panel: 'results', panelTab: 'issues' } })
  }

  async function retry() {
    const error = data.snapshot.error
    if (error && error.kind !== 'network' && error.kind !== 'unknown') {
      // 账号验证、风控和目录不可用由扫描管理原有流程处理。
      close()
      data.openPanel('home', trigger.value)
      return
    }
    if (retrying.value)
      return
    retrying.value = true
    try {
      await data.resumeBackground()
    }
    finally {
      retrying.value = false
    }
  }

  function ring() {
    return <i class="lib-match-ring" aria-hidden="true" style={{ '--progress': `${data.percent ?? 25}%` }} data-unknown={data.percent === undefined || undefined} />
  }

  function render() {
    if (mode.value === 'brief') {
      return (
        <button ref={windowRef} type="button" class="lib-match-popup lib-match-brief" aria-label={`查看进度，正在匹配 ${amount.value}`} onClick={expand}>
          {ring()}
          <span>正在匹配</span>
          <span class="ml-auto tabular-nums">{amount.value}</span>
        </button>
      )
    }
    if (mode.value === 'closed') {
      if (running.value)
        return data.snapshot.counts.matched === 0 ? null : ring()
      return available.value ? <i class="lib-match-dot" aria-hidden="true" /> : null
    }
    const { counts } = data.snapshot
    return (
      <section
        ref={windowRef}
        class="lib-match-popup lib-match-progress"
        role="dialog"
        aria-label="匹配进度"
        tabindex={-1}
        onFocusout={(event: FocusEvent) => {
          if (event.relatedTarget instanceof Node && !windowRef.value?.contains(event.relatedTarget))
            close()
        }}
      >
        <div class="flex items-center justify-between">
          <strong role="status">{title.value}</strong>
          <button type="button" onClick={() => close(true)}>收起</button>
        </div>
        <progress class="progress progress-primary w-full" max="100" value={data.percent} aria-label="匹配进度" />
        <div class="flex flex-wrap justify-between gap-2 text-xs tabular-nums">
          <span>{`已处理 ${amount.value}`}</span>
          <span>{`成功 ${counts.matched}`}</span>
          {counts.unmatched > (counts.ignored ?? 0) && <span>{`未匹配 ${counts.unmatched - (counts.ignored ?? 0)}`}</span>}
          <span>{`失败 ${counts.failed}`}</span>
        </div>
        {issues.value > 0 && <p class="text-xs">{`需人工处理 ${issueCounts(counts).manual} · 自动重试 ${issueCounts(counts).automatic}`}</p>}
        {interrupted.value
          ? <button type="button" disabled={retrying.value} onClick={retry}>重试</button>
          : !running.value && issues.value > 0 && <button type="button" onClick={manage}>查看详情</button>}
      </section>
    )
  }
  return { available, expand, render, title }
}
