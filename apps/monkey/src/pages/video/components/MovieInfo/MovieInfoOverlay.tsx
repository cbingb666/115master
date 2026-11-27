import type { PropType, SlotsType, VNodeChild } from 'vue'
import type { useMovieInfoOverlay } from './useMovieInfoOverlay'
import { useReducedMotion } from '@115master/ui'
import { defineComponent } from 'vue'
import styles from './MovieInfoOverlay.module.css'

export const MovieInfoOverlay = defineComponent({
  name: 'MovieInfoOverlay',
  props: {
    overlay: { type: Object as PropType<ReturnType<typeof useMovieInfoOverlay>>, required: true },
    overlayId: { type: String, required: true },
    setScrollElement: { type: Function as PropType<(element: HTMLElement | null) => void>, required: true },
  },
  slots: Object as SlotsType<{ default: () => VNodeChild }>,
  setup(props, { slots }) {
    const reducedMotion = useReducedMotion()

    return () => {
      const { progress, isOpen, isInteractive, isAnimating, reset } = props.overlay
      const remaining = 1 - progress.value
      const animate = isAnimating.value && styles.animate
      const scrim = ['ui-z-scrim pointer-events-none absolute inset-0', animate]
      const scrimStyle = {
        opacity: progress.value,
        transform: reducedMotion.value || progress.value > 0.995 ? 'none' : `translateY(${remaining * 14}vh)`,
      }

      return (
        <>
          <div class={[scrim, styles.scrimBlurLight]} style={scrimStyle} aria-hidden="true" />
          <div class={[scrim, styles.scrimBlurMid]} style={scrimStyle} aria-hidden="true" />
          <div class={[scrim, styles.scrimBlurDeep]} style={scrimStyle} aria-hidden="true" />
          <div class={[scrim, styles.scrimGradient]} style={scrimStyle} aria-hidden="true" />
          {isOpen.value && (
            <button
              type="button"
              data-app-movie-info-backdrop=""
              aria-label="返回全屏播放"
              class="ui-z-sheet absolute inset-x-0 top-0 h-1/4 w-full cursor-pointer bg-transparent focus-visible:outline-2 focus-visible:-outline-offset-2"
              onClick={reset}
            />
          )}
          <section
            id={props.overlayId}
            data-app-movie-info-overlay=""
            data-theme="dark"
            aria-label="影片信息"
            inert={!isInteractive.value || undefined}
            aria-hidden={!isInteractive.value || undefined}
            class={[styles.content, animate, !isInteractive.value && 'pointer-events-none', 'ui-z-sheet text-base-content absolute inset-x-0 bottom-0 h-3/4 bg-transparent']}
            style={{
              opacity: Math.min(progress.value * 1.45, 1),
              transform: reducedMotion.value ? 'none' : `translateY(${remaining * 100}%)`,
            }}
          >
            <div
              ref={element => props.setScrollElement(element instanceof HTMLElement ? element : null)}
              data-app-movie-info-scroll=""
              tabindex={0}
              aria-label="影片信息内容"
              class={[styles.scroll, 'h-full overflow-y-auto overscroll-contain outline-hidden']}
            >
              <div class="mx-auto max-w-7xl px-4 pb-6 sm:px-6">{slots.default?.()}</div>
            </div>
          </section>
        </>
      )
    }
  },
})
