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
    function bindScrollRef(element: unknown) {
      props.setScrollElement(element instanceof HTMLElement ? element : null)
    }

    return () => {
      const { visualProgress, scrollCover, isOpen, isInteractive, close } = props.overlay
      const visual = visualProgress.value
      const remaining = 1 - visual
      const isMoving = !reducedMotion.value && visual > 0 && visual < 1
      const willChange = isMoving ? 'transform, opacity' : undefined
      const scrim = 'ui-z-scrim pointer-events-none absolute inset-0'
      const scrimStyle = {
        opacity: visual,
        willChange: isMoving ? 'opacity' : undefined,
      }
      const fullScrimOpacity = visual * scrollCover.value
      const fullScrimStyle = {
        opacity: fullScrimOpacity,
        visibility: fullScrimOpacity > 0 ? 'visible' as const : 'hidden' as const,
        willChange: isMoving || (fullScrimOpacity > 0 && fullScrimOpacity < 1) ? 'opacity' : undefined,
      }

      return (
        <>
          <div class={[scrim, styles.scrimBlurLight]} style={scrimStyle} aria-hidden="true" />
          <div class={[scrim, styles.scrimBlurMid]} style={scrimStyle} aria-hidden="true" />
          <div class={[scrim, styles.scrimBlurDeep]} style={scrimStyle} aria-hidden="true" />
          <div class={[scrim, styles.scrimGradient]} style={scrimStyle} aria-hidden="true" />
          <div
            data-app-movie-info-full-scrim=""
            class={[scrim, styles.scrimFull]}
            style={fullScrimStyle}
            aria-hidden="true"
          />
          <section
            id={props.overlayId}
            data-app-movie-info-overlay=""
            data-theme="dark"
            aria-label="影片信息"
            inert={!isInteractive.value || undefined}
            aria-hidden={!isInteractive.value || undefined}
            class={[!isInteractive.value && 'pointer-events-none', 'ui-z-sheet text-base-content absolute inset-0 bg-transparent']}
            style={{
              opacity: Math.min(visual * 1.45, 1),
              transform: reducedMotion.value || visual >= 1 ? 'none' : `translateY(${remaining * 66.6667}%)`,
              willChange,
            }}
          >
            <div
              ref={bindScrollRef}
              data-app-movie-info-scroll=""
              tabindex={0}
              aria-label="影片信息内容"
              class="h-full overflow-y-auto overscroll-contain outline-hidden"
            >
              <div class="relative w-full pt-[33.3333vh] pb-6">
                {isOpen.value && (
                  <button
                    type="button"
                    data-app-movie-info-backdrop=""
                    aria-label="返回全屏播放"
                    class="absolute inset-x-0 top-0 h-[33.3333vh] w-full cursor-pointer bg-transparent focus-visible:outline-2 focus-visible:-outline-offset-2"
                    onClick={close}
                  />
                )}
                {slots.default?.()}
              </div>
            </div>
          </section>
        </>
      )
    }
  },
})
