import type {
  ExtractPublicPropTypes,
  SlotsType,
  VNodeChild,
} from 'vue'
import {
  defineComponent,
  nextTick,
  onBeforeUnmount,
  onMounted,
  shallowRef,
  useId,
  watch,
} from 'vue'
import { Drawer } from '../Drawer/Drawer'
import { DrawerHeader } from '../Drawer/DrawerHeader'
import { DrawerTitle } from '../Drawer/DrawerTitle'
import { FieldGroup } from '../FieldGroup/FieldGroup'
import { Popup } from '../Popup/Popup'

export interface ResponsiveMenuTrigger {
  'aria-controls': string
  'aria-expanded': boolean
  'aria-haspopup': 'dialog' | 'menu'
  'aria-label': string
  'onClick': () => void
}

const props = {
  title: {
    type: String,
    required: true,
  },
} as const

export type ResponsiveMenuProps = ExtractPublicPropTypes<typeof props>

const desktopQuery = '(min-width: 40rem)'
const itemSelector
  = ':is(a, button, input, summary, [role^="menuitem"]):not(:disabled):not([aria-disabled="true"])'
const actionSelector
  = ':is(a, button, input, label, [role^="menuitem"]):not(:disabled):not([aria-disabled="true"])'

/** An anchored Popup Menu that promotes to a Modal Drawer on compact viewports. */
export const ResponsiveMenu = defineComponent({
  name: 'ResponsiveMenu',

  props,

  slots: Object as SlotsType<{
    default?: () => VNodeChild
    target: (trigger: ResponsiveMenuTrigger) => VNodeChild
  }>,

  setup(props, { slots }) {
    const anchor = shallowRef<HTMLElement>()
    const menu = shallowRef<HTMLElement>()
    const open = shallowRef(false)
    const desktop = shallowRef(globalThis.matchMedia?.(desktopQuery).matches ?? true)
    const id = `ui-responsive-menu-${useId()}`
    let media: MediaQueryList | undefined

    function close() {
      open.value = false
    }

    function toggle() {
      open.value = !open.value
    }

    function items() {
      if (!menu.value)
        return []
      return [...menu.value.querySelectorAll<HTMLElement>(itemSelector)]
    }

    function focus(delta: number) {
      const available = items()

      if (available.length === 0)
        return
      const index = available.indexOf(document.activeElement as HTMLElement)
      const next = index === -1
        ? (delta > 0 ? 0 : available.length - 1)
        : (index + delta + available.length) % available.length

      available[next]?.focus()
    }

    function keydown(event: KeyboardEvent) {
      if (event.key === 'ArrowDown') {
        event.preventDefault()
        focus(1)
        return
      }
      if (event.key === 'ArrowUp') {
        event.preventDefault()
        focus(-1)
        return
      }
      if (event.key === 'Home') {
        event.preventDefault()
        items()[0]?.focus()
        return
      }
      if (event.key === 'End') {
        event.preventDefault()
        const available = items()

        available[available.length - 1]?.focus()
        return
      }
      if (event.key === 'Tab') {
        event.preventDefault()
        focus(event.shiftKey ? -1 : 1)
      }
    }

    function select(event: MouseEvent) {
      if (!(event.target instanceof Element) || !event.target.closest(actionSelector))
        return
      requestAnimationFrame(close)
    }

    function trigger(): ResponsiveMenuTrigger {
      return {
        'aria-controls': id,
        'aria-expanded': open.value,
        'aria-haspopup': desktop.value ? 'menu' : 'dialog',
        'aria-label': props.title,
        'onClick': toggle,
      }
    }

    watch(desktop, () => {
      if (open.value)
        close()
    })

    onMounted(() => {
      media = window.matchMedia(desktopQuery)
      desktop.value = media.matches
      media.addEventListener('change', mode)
    })
    onBeforeUnmount(() => {
      media?.removeEventListener('change', mode)
      media = undefined
    })

    function mode(event: MediaQueryListEvent) {
      desktop.value = event.matches
    }

    return () => (
      <>
        <span ref={anchor} class="inline-flex" data-ui-responsive-menu-trigger="">
          {slots.target(trigger())}
        </span>

        {desktop.value
          ? (
              <Popup
                open={open.value}
                anchor={anchor.value}
                placement="bottom-end"
                role="presentation"
                class="ui-responsive-menu__dropdown"
                data-ui-responsive-menu="dropdown"
                onUpdate:open={value => open.value = value}
                onOpened={() => void nextTick(() => menu.value?.focus())}
              >
                <ul
                  ref={menu}
                  id={id}
                  aria-label={props.title}
                  class="ui-menu menu min-w-44 p-1.5 outline-none [--menu-active-bg:color-mix(in_oklab,var(--color-base-content)_14%,transparent)] [--menu-active-fg:currentColor]"
                  data-ui-responsive-menu="dropdown"
                  role="menu"
                  tabindex={-1}
                  onClick={select}
                  onKeydown={keydown}
                >
                  {slots.default?.()}
                </ul>
              </Popup>
            )
          : (
              <Drawer
                open={open.value}
                label={props.title}
                placement="bottom"
                size="sm"
                initialFocus={() => menu.value}
                class="ui-responsive-menu__drawer"
                data-ui-responsive-menu="drawer"
                onUpdate:open={value => open.value = value}
              >
                <section class="ui-responsive-menu__sheet">
                  <DrawerHeader><DrawerTitle>{props.title}</DrawerTitle></DrawerHeader>
                  <div class="ui-responsive-menu__content">
                    <FieldGroup class="w-full">
                      <ul
                        ref={menu}
                        id={id}
                        aria-label={props.title}
                        class="ui-responsive-menu__items outline-none"
                        role="menu"
                        tabindex={-1}
                        onClick={select}
                        onKeydown={keydown}
                      >
                        {slots.default?.()}
                      </ul>
                    </FieldGroup>
                  </div>
                </section>
              </Drawer>
            )}
      </>
    )
  },
})
