import type { SlotsType, VNodeChild } from 'vue'
import { computed, defineComponent, onMounted, onUnmounted, Transition } from 'vue'
import { useControlsMouseDetection } from '../../hooks/useControlsMouseDetection'
import { usePlayerContext } from '../../hooks/usePlayerProvide'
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

    useControlsMouseDetection(controls.headerRef)

    /** 显示/隐藏控制栏 */
    const show = computed(() => {
      return controls.visible.value
    })
    onMounted(() => controls.setLayerVisible('header', show.value))
    onUnmounted(() => controls.setLayerVisible('header', false))

    return () => (
      <Transition
        onBeforeEnter={() => controls.setLayerVisible('header', true)}
        onAfterLeave={() => controls.setLayerVisible('header', false)}
        enterActiveClass="transition-opacity duration-300 ease-[var(--ui-ease-enter)] motion-reduce:transition-none"
        leaveActiveClass="transition-opacity duration-300 ease-[var(--ui-ease-exit)] motion-reduce:transition-none"
        enterFromClass="opacity-0"
        leaveToClass="opacity-0"
        v-slots={{
          default: () => (
            (show.value && (
              <div ref={controls.headerRef} data-app-player-control-header="" class={['relative transform-gpu', { hidden: progressBar.isDragging.value }]}>
                <div
                  class="relative flex w-full items-start gap-3 px-4 py-5 sm:px-6"
                >
                  <div class="min-w-0 flex-1">
                    <div
                      data-app-player-header-info=""
                      class={[
                        'flex w-full max-w-full min-w-0 items-start gap-2 sm:w-fit',
                        controlLayerStyles.headerInfo,
                      ]}
                    >
                      {slots.leading && (
                        <div class="shrink-0">{slots.leading?.()}</div>
                      )}
                      <div class="grid min-w-0 flex-1 grid-cols-[1.25rem_minmax(0,1fr)] gap-x-2 gap-y-1 [--x-player-header-columns:subgrid] [&>*]:col-span-full">
                        {slots.left?.()}
                        <div class="col-span-full grid min-w-0 grid-cols-subgrid gap-x-2 gap-y-1 empty:hidden">
                          {slots.details?.()}
                          <SubtitleInfo />
                        </div>
                      </div>
                    </div>
                  </div>
                  <div role="group" aria-label="播放器快捷操作" class="shrink-0">{slots.right?.()}</div>
                </div>
              </div>
            ))
          ),
        }}
      />
    )
  },
})
