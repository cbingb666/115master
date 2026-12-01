import type { ExtractPublicPropTypes, PropType, SlotsType, VNodeChild } from 'vue'
import type { ModalEntry } from './context'
import type { ModalService } from './service'
import {
  computed,
  defineComponent,
  inject,
  nextTick,
  provide,
  shallowReactive,
} from 'vue'
import { modalHostKey } from './context'
import { renderModalEntries, useModalServiceHost } from './service'

function available(element: HTMLElement | undefined): element is HTMLElement {
  if (!element?.isConnected || element.matches(':disabled'))
    return false

  const inert = element.closest('[inert]')
  if (!inert)
    return true
  const dialog = element.closest('dialog:modal')

  // A native modal escapes inertness inherited from outside its own root.
  return !!dialog && !dialog.contains(inert)
}

/** Coordinates the native top-layer surfaces owned by one Vue application. */
export const ModalHost = defineComponent({
  name: 'ModalHost',

  props: {
    service: {
      type: Object as PropType<ModalService>,
      default: undefined,
    },
  },

  slots: Object as SlotsType<{
    default?: () => VNodeChild
  }>,

  setup(props, { slots }) {
    if (inject(modalHostKey, null))
      throw new Error('ModalHost cannot be nested inside another ModalHost.')

    const entries = shallowReactive<ModalEntry[]>([])
    const retained = shallowReactive(new Set<symbol>())
    const service = useModalServiceHost(props.service)
    const active = computed(() => entries.length > 0)
    const element = computed(() => entries[entries.length - 1]?.element)
    let operation = Promise.resolve()

    function schedule(task: () => Promise<void> | void) {
      operation = operation.then(task, task)
    }

    function background(index: number) {
      const entry = entries[index]
      const previous = entries[index - 1]

      if (entry?.kind === 'native' && entry.keepPreviousVisible && previous?.kind === 'native')
        return previous
    }

    function activate(entry: ModalEntry) {
      const active = entries.find(item => item.id === entry.id)

      if (active) {
        active.element = entry.element
        active.current = entry.current
        active.focus = entry.focus
        active.present = entry.present
        active.suspend = entry.suspend
        active.resume = entry.resume
        return
      }
      const parent = entries[entries.length - 1]

      if (parent)
        entry.previous = parent.current() ?? entry.previous
      entries.push(entry)
      const visible = background(entries.length - 1)

      if (visible)
        retained.add(visible.id)
      schedule(async () => {
        const index = entries.indexOf(entry)

        if (index === -1)
          return
        if (entry.kind === 'external') {
          // An invisible native modal still blocks an external viewer's document.
          await Promise.all(entries.slice(0, index).map(item => item.suspend()))
        }
        else if (parent && parent !== visible && entries.includes(parent)) {
          await parent.suspend()
        }
        if (entries.includes(entry))
          await entry.present()
      })
    }

    function cancel(id: symbol) {
      const entry = entries.find(entry => entry.id === id)

      if (entry)
        entry.close = undefined
    }

    function request(id: symbol, close: () => void) {
      const index = entries.findIndex(entry => entry.id === id)

      if (index === -1 || index === entries.length - 1) {
        close()
        return
      }
      entries[index]!.close = close
    }

    function settle(id: symbol) {
      const index = entries.findIndex(entry => entry.id === id)

      if (index === -1)
        return false

      const entry = entries[index]
      const wasTop = index === entries.length - 1
      const child = entries[index + 1]

      if (child?.previous && entry.element.contains(child.previous))
        child.previous = entry.previous

      entries.splice(index, 1)
      retained.delete(id)

      // Vue 的 computed 在下次读取前仍持有旧值，及时释放已关闭的外部预览 DOM。
      void element.value
      if (!wasTop)
        return true

      const parent = entries[entries.length - 1]
      const expected = parent?.id
      if (parent)
        retained.delete(parent.id)

      schedule(async () => {
        if (entries[entries.length - 1]?.id !== expected)
          return
        if (parent?.close) {
          const close = parent.close

          parent.close = undefined
          await nextTick()
          if (entries[entries.length - 1]?.id === expected) {
            close()
            return
          }
          const pending = entries.find(entry => entry.id === expected)

          if (pending)
            pending.close = close
          return
        }
        if (parent) {
          const visible = background(entries.length - 1)
          if (visible && parent.kind === 'native' && !parent.element.open) {
            retained.add(visible.id)
            await visible.resume()
            if (entries[entries.length - 1]?.id !== expected)
              return
          }
          await parent.resume()
          if (entries[entries.length - 1]?.id !== expected)
            return
          if (available(entry.previous) && parent.element.contains(entry.previous)) {
            entry.previous.focus({ preventScroll: true })
            return
          }
          parent.focus()
          return
        }
        if (available(entry.previous))
          entry.previous.focus({ preventScroll: true })
      })
      return true
    }

    provide(modalHostKey, {
      active,
      activate,
      cancel,
      request,
      settle,
      element,
      top: id => entries[entries.length - 1]?.id === id,
      obscured: id => retained.has(id)
        && entries[entries.length - 1]?.id !== id
        && background(entries.length - 1)?.id !== id,
    })

    return () => (
      <>
        {slots.default?.()}
        {renderModalEntries(service)}
      </>
    )
  },
})

export type ModalHostProps = ExtractPublicPropTypes<typeof ModalHost.props>
