import type { Ref } from 'vue'
import { issueCounts } from '@115master/media-library'
import { isUnresolvedShortcut } from '@115master/shared/shortcuts'
import { useEventListener } from '@vueuse/core'
import { computed, nextTick, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { useMediaLibraryStore } from '@/mediaLibrary'
import './matchProgress.css'

export function useMatchProgress(trigger: Ref<HTMLButtonElement | undefined>, menuOpen: Ref<boolean>) {
  const data = useMediaLibraryStore()
  const router = useRouter()
  const windowRef = ref<HTMLElement>()
  const mode = ref<'closed' | 'open'>('closed')
  const retrying = ref(false)
  const interrupted = computed(() => Boolean(data.snapshot.error || data.snapshot.backgroundPaused))
  const issues = computed(() => issueCounts(data.snapshot.counts))
  const running = computed(() => data.displayState === 'building')
  const available = computed(() => running.value || interrupted.value || issues.value.total > 0)
  const title = computed(() => {
    if (data.snapshot.error)
      return '匹配已中断'
    if (data.snapshot.backgroundPaused)
      return '匹配已暂停'
    if (running.value)
      return '正在匹配'
    const counts = data.snapshot.counts
    const { automatic, total } = issues.value
    if (automatic === total && automatic > 0)
      return `${automatic} 个视频等待自动重试`
    if (automatic)
      return `有 ${total} 个视频待处理`
    const failed = counts.failed
    const unmatched = counts.unmatched - (counts.ignored ?? 0)
    if (unmatched && failed)
      return `有 ${total} 个视频待处理`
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
    mode.value = 'open'
    void nextTick(() => windowRef.value?.focus({ preventScroll: true }))
  }

  watch(() => data.snapshot.uid, () => close())
  watch([available, menuOpen, () => data.panelOpen], ([hasStatus, menu, panel]) => {
    if (mode.value === 'open' && (!hasStatus || menu || panel))
      close(windowRef.value?.contains(document.activeElement))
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
    if (data.snapshot.error) {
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

  function render() {
    if (mode.value === 'closed')
      return !running.value && available.value ? <i class="lib-match-dot" aria-hidden="true" /> : null
    const { counts } = data.snapshot
    const { automatic, manual } = issues.value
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
        {running.value && <progress class="progress progress-primary w-full" max="100" value={data.percent} aria-label="匹配进度" />}
        <div class="lib-match-counts">
          <span>{`已处理 ${amount.value}`}</span>
          <span>{`已匹配 ${counts.matched}`}</span>
          {manual > 0 && <span>{`需人工处理 ${manual}`}</span>}
          {automatic > 0 && <span>{`自动重试 ${automatic}`}</span>}
        </div>
        {interrupted.value
          ? <button type="button" class="lib-match-action" disabled={retrying.value} onClick={retry}>{data.snapshot.error ? '处理问题' : '继续匹配'}</button>
          : issues.value.total > 0 && <button type="button" class="lib-match-action" onClick={manage}>{manual ? '查看待处理记录' : '查看自动重试记录'}</button>}
      </section>
    )
  }
  return { available, expand, render, title }
}
