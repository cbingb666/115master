import type { PropType } from 'vue'
import type { DriveNfoDetailsData, NfoArtwork } from '@/adapters/movieSource'
import { defineComponent, ref, shallowRef } from 'vue'
import { useImagePreviewer } from '@/components/ImagePreviewer'
import { useDragScroll } from '@/hooks/useDragScroll'
import { Utils115 } from '@/utils/utils115'

const artLabels = { poster: '海报', thumb: '缩略图', fanart: '剧照' }

export const NfoDetails = defineComponent({
  name: 'NfoDetails',
  props: {
    data: { type: Object as PropType<DriveNfoDetailsData>, required: true },
  },
  setup(props) {
    const viewer = useImagePreviewer()
    const brokenImages = shallowRef(new Set<string>())
    const relatedRef = ref<HTMLElement | null>(null)
    useDragScroll(relatedRef, { ignoreInteractive: false })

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
            cover ? 'aspect-[2/3] w-[31%] max-w-30 @3xl:max-w-40' : image.role === 'actor' ? 'size-16 rounded-full' : 'aspect-video w-32 @3xl:w-48',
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
                  sizes={cover ? '160px' : '192px'}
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

    return () => {
      const { title, kind, originalTitle, movie, summary, meta, episode, ratings, rows, artwork } = props.data
      const poster = artwork.find(image => image.role === 'poster') ?? artwork.find(image => image.role === 'thumb')
      const other = artwork.filter(image => image !== poster)
      return (
        <div class={[
          'grid items-start gap-5 py-4 text-sm [overflow-wrap:anywhere]',
          rows.length > 0 && '@3xl:grid-cols-[1.35fr_1fr] @3xl:gap-10',
        ]}
        >
          <div class="min-w-0 space-y-5">
            <div class="flex items-center gap-4">
              {poster && renderArtwork(poster, artwork, true)}
              <div class="min-w-0 flex-1 space-y-2">
                <div class="ui-text-muted text-xs">{episode || kind}</div>
                {title && <h3 class="text-xl leading-snug font-semibold @3xl:text-2xl">{title}</h3>}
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
              <div ref={relatedRef} class="drag-scroll flex items-center gap-3 overflow-x-auto pb-1" aria-label="相关图片">
                {other.map(image => renderArtwork(image, artwork))}
              </div>
            )}
          </div>
          {rows.length > 0 && (
            <dl class="divide-base-content/10 min-w-0 divide-y">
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
  },
})
