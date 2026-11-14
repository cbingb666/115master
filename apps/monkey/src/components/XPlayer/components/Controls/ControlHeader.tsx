import type { SlotsType, VNodeChild } from 'vue'
import { computed, defineComponent, shallowRef, Transition } from 'vue'
import { useControlsMouseDetection } from '@/components/XPlayer/hooks/useControlsMouseDetection'
import { usePlayerContext } from '@/components/XPlayer/hooks/usePlayerProvide'
import { clsx } from '@/utils/clsx'
import controlLayerStyles from './Controls.module.css'
import SubtitleInfo from './SubtitleInfo'

export default defineComponent({
  name: 'ControlHeader',

  slots: Object as SlotsType<{
    leading?: () => VNodeChild
    left: () => VNodeChild
    details?: () => VNodeChild
    right: () => VNodeChild
  }>,

  setup(_props, { slots }) {
    const { controls, progressBar } = usePlayerContext()

    const styles = clsx({
      root: [
        'relative',
        'transform-gpu',
      ],
      content: {
        root: 'relative flex items-start gap-3 px-4 py-5 sm:px-6',
        /** 辅助信息使用固定图标列，序号只参与标题行布局。 */
        body: [
          'grid min-w-0 flex-1 grid-cols-[1.25rem_minmax(0,1fr)] gap-x-2 gap-y-0.5 bg-transparent [--x-player-header-columns:subgrid] [&>*]:col-span-full',
          controlLayerStyles.headerInfo,
        ],
      },
    })

    const controlHeaderRef = shallowRef<HTMLDivElement | null>(null)

    useControlsMouseDetection(controlHeaderRef)

    /** 显示/隐藏控制栏 */
    const show = computed(() => {
      return controls.visible.value
    })

    return () => (
      <Transition
        enterActiveClass="transition-all duration-300 ease-[var(--ui-ease-enter)]"
        leaveActiveClass="transition-all duration-300 ease-[var(--ui-ease-exit)]"
        enterFromClass="opacity-0"
        leaveToClass="opacity-0"
        v-slots={{
          default: () => (
            (show.value && (
              <div ref={controlHeaderRef} class={[styles.root, { hidden: progressBar.isDragging.value || progressBar.isSeeking.value }]}>
                <div
                  class={[
                    styles.content.root,
                  ]}
                >
                  {slots.leading && (
                    <div class="shrink-0">{slots.leading?.()}</div>
                  )}
                  <div data-theme="dark" class={styles.content.body}>
                    {slots.left?.()}
                    <div class="col-span-full grid min-w-0 grid-cols-subgrid gap-x-2 gap-y-0.5 empty:hidden">
                      {slots.details?.()}
                      <SubtitleInfo />
                    </div>
                  </div>
                  <div class="shrink-0">{slots.right?.()}</div>
                </div>
              </div>
            ))
          ),
        }}
      />
    )
  },
})
