import type { PropType, VNodeChild } from 'vue'
import type { Release } from './releases'
import { useModalMonitor } from '@115master/ui'
import { useDocumentVisibility, useIntersectionObserver } from '@vueuse/core'
import dayjs from 'dayjs'
import { defineComponent, ref, shallowRef, watchPostEffect } from 'vue'
import { I, Icon } from '@/icons'
import { releaseTimestamp } from './releases'
import { currentTag, markCurrentSeen } from './version'
import './releases.css'

export function releaseDate(release: Release) {
  const timestamp = releaseTimestamp(release)
  return <time class="text-xs tabular-nums" datetime={timestamp}>{dayjs(timestamp).format('YYYY.MM.DD')}</time>
}

export function sourceLink(url: string, label: string) {
  return (
    <a class="ui-text-muted hover:text-primary inline-flex items-center gap-1 text-xs" href={url} target="_blank" rel="noopener noreferrer">
      <span class="link">{label}</span>
      <Icon name={I.EXTERNAL_LINK} size="xs" aria-hidden="true" />
    </a>
  )
}

function inline(text: string) {
  const nodes: VNodeChild[] = []
  const tokens = /`([^`]+)`|(!?)\[([^\][\n]+)\]\(([^\s)]+)\)|\*\*([^*]+)\*\*|https:\/\/github\.com\/[^\s)]+/g
  let offset = 0
  for (const match of text.matchAll(tokens)) {
    const [token, code, image, label, href, strong] = match
    nodes.push(text.slice(offset, match.index))
    const url = href ?? token
    if (code)
      nodes.push(<code>{code}</code>)
    else if (strong)
      nodes.push(<strong>{strong}</strong>)
    else if (!image && url.startsWith('https://github.com/'))
      nodes.push(<a class="link text-primary" href={url} target="_blank" rel="noopener noreferrer">{label?.replace(/`/g, '') ?? url}</a>)
    else
      nodes.push(label)
    offset = match.index + token.length
  }
  nodes.push(text.slice(offset))
  return nodes
}

function markdown(body: string) {
  const blocks: VNodeChild[] = []
  let items: VNodeChild[] = []
  let ordered = false
  function flush() {
    if (items.length)
      blocks.push(ordered ? <ol>{items}</ol> : <ul>{items}</ul>)
    items = []
  }
  for (const line of body.split(/\r?\n/)) {
    const item = /^(\s*)([-*+]|\d+\.)\s+(.+)/.exec(line)
    if (item) {
      const numbered = item[2].endsWith('.')
      if (ordered !== numbered)
        flush()
      ordered = numbered
      items.push(<li class={item[1] && 'ms-5'}>{inline(item[3])}</li>)
      continue
    }
    flush()
    const heading = /^#{1,6}\s+(.+)/.exec(line)
    if (heading)
      blocks.push(<h4>{inline(heading[1])}</h4>)
    else if (line.trim())
      blocks.push(<p>{inline(line)}</p>)
  }
  flush()
  return blocks
}

export const ReleaseBody = defineComponent({
  props: { release: { type: Object as PropType<Release>, required: true } },
  setup(props) {
    const body = shallowRef<HTMLElement>()
    const visible = ref(false)
    const visibility = useDocumentVisibility()
    const modal = useModalMonitor()
    const { stop } = useIntersectionObserver(body, ([entry]) => {
      visible.value = entry.isIntersecting && entry.intersectionRatio > 0
    })
    const finish = watchPostEffect(() => {
      if (visible.value && visibility.value === 'visible' && body.value && modal.element.value?.contains(body.value)
        && props.release.tag_name === currentTag && props.release.body) {
        markCurrentSeen()
        stop()
        finish()
      }
    })
    return () => (
      <div ref={body} class="app-release-body">
        {props.release.body ? markdown(props.release.body) : '暂无发布说明'}
      </div>
    )
  },
})
