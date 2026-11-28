import type {
  ExtractPublicPropTypes,
  PropType,
  StyleValue,
  VNode,
} from 'vue'
import { computed, defineComponent, onMounted, onUnmounted, ref, watch } from 'vue'
import { StatusFeedback } from '../StatusFeedback/StatusFeedback'

export type ImageFit = 'cover' | 'contain'
export type ImageFallback = VNode | (() => VNode)

export interface ImageResource {
  src: string
  dispose?: () => void
}

/**
 * An application-owned image source adapter. The key must change whenever
 * loader configuration changes so Image can invalidate the active request.
 */
export interface ImageLoader {
  key: string
  load: (src: string, signal: AbortSignal) => Promise<ImageResource>
}

const imageProps = {
  src: { type: String, required: true },
  alt: { type: String, default: '' },
  fit: { type: String as PropType<ImageFit>, default: 'cover' },
  imgClass: { type: String, default: '' },
  lazy: { type: Boolean, default: false },
  showSkeleton: { type: Boolean, default: true },
  draggable: { type: Boolean, default: true },
  loader: { type: Object as PropType<ImageLoader>, default: undefined },
  fallback: { type: [Object, Function] as PropType<ImageFallback>, default: undefined },
} as const

export type ImageProps = ExtractPublicPropTypes<typeof imageProps>

type LoadState = 'loading' | 'error' | 'success'

function BrokenImageIcon() {
  return (
    <svg
      aria-hidden="true"
      class="size-[1em]"
      fill="none"
      viewBox="0 0 24 24"
      stroke="currentColor"
      stroke-width="1.75"
      stroke-linecap="round"
      stroke-linejoin="round"
    >
      <path d="M10.3 4H18a2 2 0 0 1 2 2v7.7" />
      <path d="M20 18a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 1-1.73" />
      <path d="m4 16 4.5-4.5 2.5 2.5" />
      <path d="m14.5 14.5 1.5-1.5 4 4" />
      <path d="m3 3 18 18" />
    </svg>
  )
}

/**
 * An application-agnostic image state container. It owns loading, stale
 * request cancellation and resource cleanup while callers own geometry,
 * accessible text and any application-specific source adapter or fallback.
 */
export const Image = defineComponent({
  name: 'Image',

  inheritAttrs: false,

  props: imageProps,

  setup(props, { attrs }) {
    const root = ref<HTMLElement>()
    const state = ref<LoadState>('loading')
    const displaySrc = ref('')
    const visible = ref(!props.lazy || typeof IntersectionObserver === 'undefined')
    let controller: AbortController | undefined
    let observer: IntersectionObserver | undefined
    let current: ImageResource | undefined
    let version = 0

    /** Keep container geometry on the root and forward remaining attrs to img. */
    const imgAttrs = computed(() =>
      Object.fromEntries(Object.entries(attrs).filter(([key]) => key !== 'class' && key !== 'style')),
    )

    function dispose(resource?: ImageResource) {
      try {
        resource?.dispose?.()
      }
      catch {
        // Resource cleanup must not block the next image state transition.
      }
    }

    function clear() {
      version += 1
      controller?.abort()
      controller = undefined
      dispose(current)
      current = undefined
      displaySrc.value = ''
    }

    async function load() {
      clear()
      const id = version
      const url = props.src
      if (!url) {
        state.value = 'error'
        return
      }
      state.value = 'loading'
      if (props.loader && props.lazy && !visible.value)
        return

      controller = new AbortController()
      try {
        const result = props.loader
          ? await props.loader.load(url, controller.signal)
          : { src: url }
        if (id !== version || controller.signal.aborted) {
          dispose(result)
          return
        }
        if (!result.src) {
          dispose(result)
          state.value = 'error'
          return
        }
        current = result
        displaySrc.value = result.src
      }
      catch {
        if (id !== version || controller.signal.aborted)
          return
        state.value = 'error'
      }
    }

    function observe() {
      observer?.disconnect()
      observer = undefined
      if (!props.lazy || typeof IntersectionObserver === 'undefined') {
        visible.value = true
        return
      }
      visible.value = false
      if (!props.loader || !root.value)
        return
      observer = new IntersectionObserver((entries) => {
        if (!entries.some(entry => entry.isIntersecting))
          return
        visible.value = true
        observer?.disconnect()
        observer = undefined
      })
      observer.observe(root.value)
    }

    watch(
      [() => props.src, () => props.loader?.key, visible],
      load,
      { immediate: true },
    )
    watch([() => props.lazy, () => Boolean(props.loader)], observe)
    onMounted(observe)
    onUnmounted(() => {
      observer?.disconnect()
      clear()
    })

    function resolveFallback(label: string) {
      if (!props.fallback) {
        return (
          <div class="ui-image-fallback h-full w-full rounded-[inherit]" title={label}>
            <StatusFeedback
              class="ui-image-fallback__feedback h-full w-full rounded-[inherit]"
              status="error"
              layout="compact"
              message="图片加载失败"
              padded={false}
            >
              {{ icon: BrokenImageIcon }}
            </StatusFeedback>
          </div>
        )
      }
      return (
        <div class="h-full w-full">
          {typeof props.fallback === 'function' ? props.fallback() : props.fallback}
        </div>
      )
    }

    return () => {
      const fit = props.fit === 'contain' ? 'object-contain' : 'object-cover'
      const failureLabel = `${props.alt || '图片'}加载失败`
      const label = state.value === 'error'
        ? failureLabel
        : !displaySrc.value && props.alt
            ? props.alt
            : undefined

      const defaultFallback = state.value === 'error' && !props.fallback

      return (
        <div
          ref={root}
          class={['relative isolate overflow-hidden', defaultFallback && 'ui-image--default-fallback', attrs.class]}
          style={attrs.style as StyleValue}
          role={label ? 'img' : undefined}
          aria-label={label}
          aria-busy={state.value === 'loading' ? 'true' : undefined}
          data-ui-image=""
        >
          {props.showSkeleton && state.value === 'loading' && (
            <div aria-hidden="true" class="skeleton ui-z-cover absolute inset-0 h-full w-full rounded-[inherit]" />
          )}
          {state.value === 'error'
            ? resolveFallback(failureLabel)
            : displaySrc.value && (
              <img
                key={displaySrc.value}
                {...imgAttrs.value}
                src={displaySrc.value}
                alt={props.alt}
                draggable={props.draggable}
                data-ui-image-origin={props.src}
                class={['block h-full w-full', fit, props.imgClass]}
                loading={props.lazy ? 'lazy' : 'eager'}
                decoding="async"
                onLoad={() => { state.value = 'success' }}
                onError={() => {
                  dispose(current)
                  current = undefined
                  displaySrc.value = ''
                  state.value = 'error'
                }}
              />
            )}
        </div>
      )
    }
  },
})
