import type { PropType, SlotsType, VNodeChild } from 'vue'
import type { useMovieInfoOverlay } from './useMovieInfoOverlay'
import { useReducedMotion } from '@115master/ui'
import { defineComponent, onMounted, shallowRef, watch } from 'vue'
import { startMovieBackdrop } from './movieBackdrop'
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
    const canvas = shallowRef<HTMLCanvasElement | null>(null)
    let backdrop: ReturnType<typeof startMovieBackdrop>
    const scrimSoftRef = shallowRef<HTMLDivElement | null>(null)
    const scrimDeepRef = shallowRef<HTMLDivElement | null>(null)
    const scrimGradientRef = shallowRef<HTMLDivElement | null>(null)
    const scrimFullBlurRef = shallowRef<HTMLDivElement | null>(null)
    const scrimFullDarkRef = shallowRef<HTMLDivElement | null>(null)
    const sectionRef = shallowRef<HTMLElement | null>(null)

    watch(canvas, (element, _, onCleanup) => {
      backdrop = element ? startMovieBackdrop(element) : undefined
      if (backdrop)
        onCleanup(backdrop.stop)
      syncVisualStyles()
    }, { flush: 'post' })

    function bindScrollRef(element: unknown) {
      props.setScrollElement(element instanceof HTMLElement ? element : null)
    }

    function applyLayerOpacity(element: HTMLDivElement | null, opacity: number, animated: boolean, hideWhenZero: boolean) {
      if (!element)
        return
      if (hideWhenZero)
        element.style.display = opacity > 0 ? '' : 'none'
      element.style.opacity = String(opacity)
      element.style.willChange = animated ? 'opacity' : ''
    }

    function syncVisualStyles() {
      const visual = props.overlay.visualProgress.value
      const cover = props.overlay.scrollCover.value
      const reduced = reducedMotion.value
      const isMoving = !reduced && visual > 0 && visual < 1
      const isTransitioningCover = cover > 0 && cover < 1
      backdrop?.update(visual, cover)
      const progressiveBlurOpacity = visual * (1 - cover)
      const fullOpacity = visual * cover

      applyLayerOpacity(scrimSoftRef.value, progressiveBlurOpacity, isMoving || isTransitioningCover, true)
      applyLayerOpacity(scrimDeepRef.value, progressiveBlurOpacity, isMoving || isTransitioningCover, true)
      applyLayerOpacity(scrimGradientRef.value, visual, isMoving, false)
      applyLayerOpacity(scrimFullBlurRef.value, fullOpacity, isMoving || isTransitioningCover, true)
      applyLayerOpacity(scrimFullDarkRef.value, fullOpacity, isMoving || isTransitioningCover, true)

      const section = sectionRef.value
      if (!section)
        return
      section.style.visibility = visual > 0 || props.overlay.isVisible.value ? 'visible' : 'hidden'
      section.style.opacity = String(Math.min(visual * 1.45, 1))
      section.style.transform = reduced || visual >= 1
        ? 'none'
        : `translate3d(0, ${(1 - visual) * 66.6667}%, 0)`
      section.style.willChange = isMoving ? 'transform, opacity' : ''
    }

    watch(
      [() => props.overlay.visualProgress.value, () => props.overlay.scrollCover.value, reducedMotion],
      syncVisualStyles,
      { flush: 'sync' },
    )
    watch(() => props.overlay.isVisible.value, syncVisualStyles, { flush: 'post' })
    onMounted(syncVisualStyles)

    return () => {
      const { isVisible, isOpen, isInteractive, close } = props.overlay
      const scrim = 'pointer-events-none absolute inset-0'
      const clippedScrim = 'pointer-events-none absolute inset-x-0 bottom-0'

      return (
        <>
          {isVisible.value && (
            <div class="ui-z-scrim pointer-events-none absolute inset-0 [contain:layout_paint]" aria-hidden="true">
              <canvas ref={canvas} class={[scrim, styles.backdrop]} />
              <div ref={scrimSoftRef} class={[clippedScrim, styles.scrimBlurSoft]} />
              <div ref={scrimDeepRef} class={[clippedScrim, styles.scrimBlurDeep]} />
              <div ref={scrimGradientRef} class={[scrim, styles.scrimGradient]} />
              <div ref={scrimFullBlurRef} data-app-movie-info-full-scrim="" class={[scrim, styles.scrimFullBlur]} />
              <div ref={scrimFullDarkRef} class={[scrim, styles.scrimFullDark]} />
            </div>
          )}
          <section
            ref={sectionRef}
            id={props.overlayId}
            data-app-movie-info-overlay=""
            data-theme="dark"
            aria-label="影片信息"
            inert={!isInteractive.value || undefined}
            aria-hidden={!isInteractive.value || undefined}
            class={[!isInteractive.value && 'pointer-events-none', 'ui-z-sheet text-base-content absolute inset-0 bg-transparent']}
          >
            <div
              ref={bindScrollRef}
              data-app-movie-info-scroll=""
              tabindex={0}
              aria-label="影片信息内容"
              class="h-full overflow-y-auto overscroll-contain outline-hidden [contain:layout_style]"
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
