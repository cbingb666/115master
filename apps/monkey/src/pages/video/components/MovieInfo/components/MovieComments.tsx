import type { PropType, VNode } from 'vue'
import type { LoadMovieComments } from '@/pages/video/data/useDataMovieInfo'
import { Loading } from '@115master/ui'
import { format, movieCode } from '@115master/utils'
import { defineComponent, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { useViewportVisibility } from '@/hooks/useViewportVisibility'
import { I, Icon } from '@/icons'
import { getMagnetLinkPrefix, isDownloadLink } from '@/utils/downloadLink'

const COMMENT_LINK = /(?<![a-z\d+.-])(?:ed2k:\/\/\|file\|[^|\r\n]+\|\d+\|[a-f\d]{32}\|(?:[^|/\s][^|\r\n]*\|)*\/|(?:https?:\/\/|ftp:\/\/|(?<magnet>magnet:\?))[^\s<>"'`，。！？；、：（）【】《》“”‘’]+)|(?<![\w+.-])(?<infoHash>[a-f\d]{40}|[a-z2-7]{32})(?![\w-])/gi
const RATING_STARS = [1, 2, 3, 4, 5]

function renderCommentContent(
  content: string,
  getMovieSearchUrl: (avNumber: string) => string,
  openOfflineDownload: (url: string) => void,
) {
  const parts: (string | VNode)[] = []
  let offset = 0

  function appendText(end: number) {
    const text = content.slice(offset, end)
    let start = 0
    for (const match of movieCode.findAvNumbers(text)) {
      parts.push(
        text.slice(start, match.index),
        <a key={offset + match.index} class="link link-primary" href={getMovieSearchUrl(match.avNumber)} target="_blank" rel="noopener noreferrer">{match.text}</a>,
      )
      start = match.index + match.text.length
    }
    parts.push(text.slice(start))
  }

  for (const { 0: candidate, groups, index } of content.matchAll(COMMENT_LINK)) {
    let label = candidate.replace(/[.,!?;:]+$/, '')
    for (const [open, close] of [['(', ')'], ['[', ']']]) {
      const extraClosers = label.split(close).length - label.split(open).length
      for (let count = 0; count < extraClosers && label.endsWith(close); count++)
        label = label.slice(0, -1)
    }
    if (groups?.magnet) {
      const magnet = getMagnetLinkPrefix(label)
      if (!magnet)
        continue
      label = magnet
    }
    const href = groups?.infoHash ? `magnet:?xt=urn:btih:${groups.infoHash}` : label
    if (!isDownloadLink(href))
      continue

    const onClick = /^(?:ed2k|magnet):/i.test(href)
      ? (event: MouseEvent) => {
          event.preventDefault()
          return openOfflineDownload(href)
        }
      : undefined
    appendText(index)
    parts.push(<a key={index} class="link link-primary" href={href} target="_blank" rel="noopener noreferrer" onClick={onClick}>{label}</a>)
    offset = index + label.length
  }
  appendText(content.length)
  return parts
}

export default defineComponent({
  name: 'MovieComments',
  props: {
    getMovieSearchUrl: { type: Function as PropType<(avNumber: string) => string>, required: true },
    loadComments: { type: Function as PropType<LoadMovieComments>, required: true },
    onOfflineDownload: { type: Function as PropType<(url: string) => void>, required: true },
  },
  setup(props) {
    const comments = shallowRef<Awaited<ReturnType<LoadMovieComments>>['comments']>([])
    const seenIds = new Set<string>()
    const status = ref<'idle' | 'loading' | 'ready' | 'error' | 'complete'>('idle')
    const nextPageTarget = ref<HTMLElement>()
    const nextPageVisible = useViewportVisibility(nextPageTarget)
    const controller = new AbortController()
    let nextPage = 1

    onMounted(loadPage)
    onBeforeUnmount(() => controller.abort())
    watch(nextPageVisible, (visible) => {
      if (visible && status.value === 'ready')
        void loadPage()
    })

    async function loadPage() {
      if (status.value === 'loading' || status.value === 'complete')
        return

      status.value = 'loading'
      try {
        const page = await props.loadComments(nextPage, controller.signal)
        if (controller.signal.aborted)
          return

        const newComments = page.comments.filter((comment) => {
          if (seenIds.has(comment.id))
            return false
          seenIds.add(comment.id)
          return true
        })
        comments.value = [...comments.value, ...newComments]
        nextPage += 1
        status.value = page.hasMore ? 'ready' : 'complete'
      }
      catch {
        if (!controller.signal.aborted)
          status.value = 'error'
      }
    }

    return () => (
      <section aria-label="影片评论" class="space-y-3">
        <h2 class="text-base font-semibold">评论</h2>
        {comments.value.length > 0 && (
          <ul class="list">
            {comments.value.map(comment => (
              <li key={comment.id} class="list-row px-0 text-sm">
                <div class="list-col-grow min-w-0">
                  <div class="text-base-content/70 mb-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                    <span class="ui-text-muted">{comment.name}</span>
                    {comment.time > 0 && <time>{format.date(comment.time)}</time>}
                    {comment.score > 0 && (
                      <div class="rating rating-xs" role="img" aria-label={`评分 ${comment.score} 星，满分 ${RATING_STARS.length} 星`}>
                        {RATING_STARS.map(star => (
                          <div key={star} class="mask mask-star-2 bg-warning" aria-current={star === comment.score ? 'true' : undefined} />
                        ))}
                      </div>
                    )}
                    <span class="inline-flex items-center gap-1" role="img" aria-label={`点赞 ${comment.likeCount}`}>
                      <Icon name={I.THUMBS_UP} size="xs" aria-hidden="true" />
                      {comment.likeCount}
                    </span>
                  </div>
                  <p class="wrap-anywhere whitespace-pre-wrap">{renderCommentContent(comment.content, props.getMovieSearchUrl, props.onOfflineDownload)}</p>
                </div>
              </li>
            ))}
          </ul>
        )}
        {(status.value === 'idle' || status.value === 'loading') && (
          <div key="loading">
            <Loading variant="text" size="sm" label="正在加载评论…" />
          </div>
        )}
        {status.value === 'ready' && <div ref={nextPageTarget} class="h-px" aria-hidden="true" />}
        {status.value === 'error' && (
          <div class="space-y-2">
            <p class="text-error text-sm" role="alert">评论加载失败</p>
            <button type="button" class="btn btn-sm" onClick={loadPage}>重试</button>
          </div>
        )}
        {status.value === 'complete' && (
          <p class="text-base-content/70 text-sm" role="status">
            {comments.value.length ? '评论已加载完毕' : '暂无评论'}
          </p>
        )}
      </section>
    )
  },
})
