import type { SlotsType, VNodeChild } from 'vue'
import { computed, defineComponent, mergeProps, nextTick, provide, shallowReactive, shallowRef, watch } from 'vue'
import { popupHostKey } from './context'

/** Coordinates non-modal interactive Popups inside one Theme scope. */
export const PopupHost = defineComponent({
  name: 'PopupHost',

  inheritAttrs: false,

  emits: {
    activeChange: (_active: boolean) => true,
  },

  slots: Object as SlotsType<{
    default?: () => VNodeChild
  }>,

  setup(_, { attrs, emit, slots }) {
    const element = shallowRef<HTMLDivElement>()
    const entries = shallowReactive<Array<{
      id: symbol
      previous?: HTMLElement
    }>>([])
    const active = computed(() => entries.length > 0)

    function activate(entry: { id: symbol, previous?: HTMLElement }) {
      if (entries.some(item => item.id === entry.id))
        return
      entries.push(entry)
    }

    function settle(id: symbol) {
      const index = entries.findIndex(entry => entry.id === id)

      if (index === -1)
        return false
      const entry = entries[index]!
      const wasTop = index === entries.length - 1

      entries.splice(index, 1)
      if (!wasTop)
        return true

      void nextTick(() => {
        if (entry.previous?.isConnected && !entry.previous.matches(':disabled'))
          entry.previous.focus({ preventScroll: true })
      })
      return true
    }

    provide(popupHostKey, {
      active,
      activate,
      settle,
      target: element,
      top: id => entries[entries.length - 1]?.id === id,
    })
    watch(active, value => emit('activeChange', value))

    return () => (
      <div
        {...mergeProps(attrs, {
          'ref': element,
          'class': 'ui-popup-host',
          'data-ui-popup-host': '',
        })}
      >
        {slots.default?.()}
      </div>
    )
  },
})
