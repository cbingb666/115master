import type { SlotsType, VNodeChild } from 'vue'
import { useActiveElement, useElementHover, useTimeoutFn } from '@vueuse/core'
import { computed, defineComponent, shallowRef, watch } from 'vue'
import { usePlayerContext } from '@/components/XPlayer/hooks/usePlayerProvide'
import PlayerControlSurface from './PlayerControlSurface'

const ExpandableControlGroup = defineComponent({
  name: 'ExpandableControlGroup',

  props: {
    label: { type: String, required: true },
    expandable: { type: Boolean, default: true },
    pip: Boolean,
  },

  slots: Object as SlotsType<{
    default?: () => VNodeChild
    expanded?: () => VNodeChild
  }>,

  setup(props, { slots }) {
    const { controls, pictureInPicture, popupActive } = usePlayerContext()
    const root = shallowRef<HTMLElement>()
    const expanded = shallowRef(false)
    const hovered = useElementHover(root)
    const active = props.pip
      ? useActiveElement({ window: pictureInPicture.overlayHost.value?.ownerDocument.defaultView ?? undefined })
      : controls.active
    const focused = computed(() => (props.pip || controls.keyboard.value)
      && !!active.value
      && !!root.value?.contains(active.value))
    const hasOpenPopup = computed(() => !props.pip && popupActive.value)
    const opening = useTimeoutFn(() => {
      expanded.value = true
    }, 60, { immediate: false })
    const closing = useTimeoutFn(() => {
      expanded.value = false
    }, 120, { immediate: false })

    watch([hovered, focused, hasOpenPopup, () => props.expandable], ([hover, focus, popup, available]) => {
      if (!available) {
        opening.stop()
        closing.stop()
        expanded.value = false
        return
      }
      if (hover || focus) {
        closing.stop()
        opening.start()
        return
      }
      opening.stop()
      if (popup) {
        closing.stop()
        return
      }
      closing.start()
    })

    return () => {
      const { pip } = props
      const isExpanded = expanded.value
      const panelContent = pip
        ? (
            <div class="min-h-0 overflow-hidden">
              <div class="flex flex-col items-center gap-1 pt-1">{slots.expanded?.()}</div>
            </div>
          )
        : (
            <PlayerControlSurface toolbar class="mb-(--x-player-control-panel-gap) w-full justify-center">
              {slots.expanded?.()}
            </PlayerControlSurface>
          )
      const panel = (
        <div
          class={[
            'grid w-full duration-200 ease-[var(--ui-ease-move)] motion-reduce:transition-none',
            isExpanded ? 'opacity-100' : 'opacity-0',
            pip
              ? 'order-1 transition-[grid-template-rows,opacity]'
              : 'absolute inset-x-0 bottom-full origin-bottom transition-[opacity,scale]',
            pip && (isExpanded ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]'),
            !pip && !isExpanded && 'scale-y-0 motion-reduce:scale-y-100',
          ]}
          inert={isExpanded ? undefined : true}
          aria-hidden={!isExpanded}
        >
          {panelContent}
        </div>
      )
      const groupContent = pip
        ? (
            <div class="absolute inset-x-0 bottom-0 flex">
              <PlayerControlSurface size="sm" class="w-full flex-col">
                <div class="order-2 shrink-0">{slots.default?.()}</div>
                {panel}
              </PlayerControlSurface>
            </div>
          )
        : (
            <>
              <PlayerControlSurface toolbar>{slots.default?.()}</PlayerControlSurface>
              {panel}
            </>
          )

      return (
        <div
          ref={root}
          role="group"
          aria-label={props.label}
          class={[
            'ui-z-raised relative flex shrink-0',
            pip && 'size-[calc(var(--x-player-pip-control-size)+2*var(--border))]',
          ]}
        >
          {groupContent}
        </div>
      )
    }
  },
})

export default ExpandableControlGroup
