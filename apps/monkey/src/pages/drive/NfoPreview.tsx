import type { PropType } from 'vue'
import type { NfoPreviewState } from './useNfoPreview'
import type { NfoMovie } from '@/utils/nfo'
import type { NfoArtwork } from '@/utils/nfoArtwork'
import { Button, DrawerCloseButton, DrawerHeader, DrawerHeaderEnd, DrawerHeaderStart, DrawerTitle, FileName, PanelScrollArea, SegmentedControl, StatusFeedback } from '@115master/ui'
import { computed, defineComponent, shallowRef } from 'vue'
import { useImagePreviewer } from '@/components/ImagePreviewer'
import { Utils115 } from '@/utils/utils115'

const modes = [{ value: 'detail', label: '详情' }, { value: 'raw', label: '原文' }] as const
const artLabels = { poster: '海报', thumb: '缩略图', fanart: '剧照' }
const streamLabels = { video: '视频', audio: '音频', subtitle: '字幕' }
const kinds = { movie: '电影', tvshow: '剧集', episodedetails: '单集' }

function movieDetails(movie: NfoMovie) {
  const names = (items: NfoMovie['directors']) => items?.map(item => item.name).join('、')
  const title = movie.title ?? movie.originalTitle ?? movie.sortTitle
  const originalTitle = movie.originalTitle !== title ? movie.originalTitle : undefined
  const summary = movie.plot ?? movie.outline
  const episode = movie.kind === 'episodedetails'
    ? [movie.showTitle, movie.season !== undefined && `第 ${movie.season} 季`, movie.episode !== undefined && `第 ${movie.episode} 集`].filter(Boolean).join(' · ')
    : undefined
  const meta = [movie.premiered ?? movie.year, names(movie.genres), movie.runtime && `${movie.runtime} 分钟`].filter(Boolean).join(' · ')
  const ratings = movie.ratings?.map(rating => [rating.name, `${rating.value} / ${rating.max}`].filter(Boolean).join(' ')).join(' · ')
  const rows: [string, string | undefined][] = [
    ['编号', movie.uniqueIds?.map(id => id.type ? `${id.value}（${id.type}）` : id.value).join('、')],
    ['导演', names(movie.directors)],
    ['编剧', names(movie.writers)],
    ['演员', movie.actors?.map(actor => actor.role ? `${actor.name}（${actor.role}）` : actor.name).join('、')],
    ['地区', movie.countries?.join('、')],
    ['片商', names(movie.studios)],
    ['系列', names(movie.sets)],
    ['标签', movie.tags?.join('、')],
    ['分级', movie.mpaa],
    ['个人评分', movie.userRating?.toString()],
  ]
  for (const stream of movie.streams ?? []) {
    const resolution = stream.width && stream.height && `${stream.width} × ${stream.height}`
    const channels = stream.channels && `${stream.channels} 声道`
    rows.push([streamLabels[stream.type], [stream.codec, resolution, stream.language, channels].filter(Boolean).join(' · ')])
  }
  return { title, originalTitle, summary, episode, meta, ratings, rows: rows.filter(([, value]) => value) }
}

export const NfoPreview = defineComponent({
  name: 'NfoPreview',
  props: {
    state: { type: Object as PropType<NfoPreviewState>, required: true },
  },
  emits: ['close', 'retry'],
  setup(props, { emit }) {
    const viewer = useImagePreviewer()
    const mode = shallowRef<'detail' | 'raw'>('detail')
    const enlarged = shallowRef(false)
    const artColumns = computed(() => {
      const state = props.state
      if (state.status !== 'ready' || state.document.movie || !/[\u2500-\u259F]/u.test(state.document.raw))
        return 0
      let rows = 0
      let columns = 0
      for (const [line] of state.document.raw.matchAll(/[^\r\n]+/g)) {
        if (/[\u2500-\u259F]{3}/u.test(line))
          rows++
        columns = Math.max(columns, line.length)
      }
      return rows >= 2 ? columns : 0
    })
    const brokenImages = shallowRef(new Set<string>())
    const details = computed(() => {
      if (props.state.status !== 'ready' || !props.state.document.movie)
        return
      const { movie } = props.state.document
      const fields = movieDetails(movie)
      const { title, summary, episode, meta, ratings, rows } = fields
      if (title || summary || episode || meta || ratings || movie.tagline || rows.length || props.state.artwork.length)
        return { ...fields, movie, artwork: props.state.artwork }
    })

    function renderArtwork(image: NfoArtwork, artwork: NfoArtwork[], cover = false) {
      const { file } = image
      const label = image.role === 'actor' ? `${image.actor}的头像` : artLabels[image.role]
      const thumbnail = Utils115.getScaleThumbnail(file.u)
      return (
        <button
          key={file.fid}
          type="button"
          class={[
            'bg-base-content/5 hover:border-primary/40 focus-visible:outline-primary border-base-content/10 relative block shrink-0 cursor-zoom-in overflow-hidden rounded-lg border focus-visible:outline-2',
            cover ? 'aspect-[2/3] w-[31%] max-w-30' : image.role === 'actor' ? 'size-16 rounded-full' : 'aspect-video w-32',
          ]}
          aria-label={`查看${label}：${file.n}`}
          title={label}
          onClick={() => viewer.open(artwork.map(item => item.file), file)}
        >
          {brokenImages.value.has(file.fid)
            ? <span class="ui-text-muted text-xs">图片加载失败</span>
            : (
                <img
                  src={file.u}
                  srcset={thumbnail === file.u ? undefined : `${thumbnail} 480w`}
                  sizes={cover ? '120px' : '128px'}
                  alt={label}
                  loading="lazy"
                  decoding="async"
                  class={['size-full', cover ? 'object-contain' : 'object-cover']}
                  onError={(event) => {
                    const img = event.currentTarget as HTMLImageElement
                    if (img.srcset)
                      img.removeAttribute('srcset')
                    else
                      brokenImages.value = new Set([...brokenImages.value, file.fid])
                  }}
                />
              )}
        </button>
      )
    }

    function renderDetails(data: NonNullable<typeof details.value>) {
      const { title, originalTitle, movie, summary, meta, episode, ratings, rows, artwork } = data
      const poster = artwork.find(image => image.role === 'poster') ?? artwork.find(image => image.role === 'thumb')
      const other = artwork.filter(image => image !== poster)
      return (
        <div class="space-y-5 py-4 text-sm [overflow-wrap:anywhere]">
          <div class="flex items-center gap-4">
            {poster && renderArtwork(poster, artwork, true)}
            <div class="min-w-0 flex-1 space-y-2">
              <div class="ui-text-muted text-xs">{episode || (movie.kind && kinds[movie.kind])}</div>
              {title && <h3 class="text-xl leading-snug font-semibold">{title}</h3>}
              {originalTitle && <p class="ui-text-muted">{originalTitle}</p>}
              {meta && <p class="leading-6">{meta}</p>}
              {ratings && (
                <p class="font-medium">
                  <span class="text-amber-500" aria-hidden="true">★ </span>
                  {ratings}
                </p>
              )}
              {movie.tagline && <p class="ui-text-muted">{movie.tagline}</p>}
            </div>
          </div>
          {summary && (
            <section class="space-y-2">
              <h4 class="font-semibold">剧情简介</h4>
              <p class="leading-6 whitespace-pre-wrap">{summary}</p>
            </section>
          )}
          {other.length > 0 && (
            <div class="flex items-center gap-3 overflow-x-auto pb-1" aria-label="相关图片">
              {other.map(image => renderArtwork(image, artwork))}
            </div>
          )}
          {rows.length > 0 && (
            <dl class="divide-base-content/10 divide-y">
              {rows.map(([label, value], index) => (
                <div key={index} class="grid grid-cols-[5em_minmax(0,1fr)] gap-3 py-2">
                  <dt class="ui-text-muted">{label}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
          )}
        </div>
      )
    }

    return () => {
      const state = props.state
      const showDetails = mode.value === 'detail' && details.value
      return (
        <aside class="relative flex h-full min-h-0 w-full flex-1 flex-col overflow-hidden" aria-label="NFO 预览" data-app-nfo-preview="">
          <DrawerHeader>
            <DrawerHeaderStart><DrawerTitle>NFO 预览</DrawerTitle></DrawerHeaderStart>
            <DrawerHeaderEnd><DrawerCloseButton label="关闭预览" onClick={() => emit('close')} /></DrawerHeaderEnd>
          </DrawerHeader>
          <div class="ui-panel-gutter ui-panel--compact border-base-content/10 flex shrink-0 items-center justify-between gap-3 border-b py-2">
            <div class="min-w-0 text-sm font-medium"><FileName name={state.item.n} lines={2} /></div>
            {artColumns.value > 0 && (
              <Button variant="ghost" size="sm" class="shrink-0" onClick={() => enlarged.value = !enlarged.value}>
                {enlarged.value ? '适应宽度' : '放大'}
              </Button>
            )}
            {details.value && (
              <SegmentedControl
                size="sm"
                class="shrink-0"
                aria-label="预览内容"
                options={modes}
                modelValue={mode.value}
                onUpdate:modelValue={value => mode.value = value}
              />
            )}
          </div>
          <PanelScrollArea key={mode.value} density="compact" inset="inline" edgeFade="standard" class="flex-1 overflow-x-hidden" aria-label="NFO 内容" role="region" aria-busy={state.status === 'loading'} tabindex={0}>
            {state.status === 'loading' && <p role="status" class="ui-text-muted py-6 text-sm">正在读取 NFO…</p>}
            {state.status === 'error' && <StatusFeedback status="error" layout="panel" message="无法读取 NFO" description={state.message} retryLabel="重试" onRetry={() => emit('retry')} />}
            {state.status === 'ready' && showDetails && renderDetails(showDetails)}
            {state.status === 'ready' && !showDetails && (artColumns.value
              ? (
                  <div class="bg-base-content/5 [container-type:inline-size] my-3 rounded-lg p-2">
                    <pre
                      class="overflow-x-auto font-mono text-base leading-none tracking-normal whitespace-pre"
                      style={{ fontSize: enlarged.value ? undefined : `clamp(7px, ${160 / artColumns.value}cqi, 14px)` }}
                    >
                      {state.document.raw}
                    </pre>
                  </div>
                )
              : <pre class="bg-base-content/5 my-3 min-w-0 rounded-lg p-3 text-xs leading-6 [overflow-wrap:anywhere] whitespace-pre-wrap">{state.document.raw || '文件为空'}</pre>)}
          </PanelScrollArea>
        </aside>
      )
    }
  },
})
