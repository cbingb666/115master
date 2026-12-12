import type {
  ExtractPublicPropTypes,
  PropType,
  SlotsType,
  VNodeChild,
} from 'vue'
import type { PopupPlacement } from '../Popup/Popup'
import {
  defineComponent,
  onBeforeUnmount,
  onMounted,
  shallowRef,
  useId,
  watch,
} from 'vue'
import { Drawer } from '../Drawer/Drawer'
import { DrawerHeader } from '../Drawer/DrawerHeader'
import { DrawerTitle } from '../Drawer/DrawerTitle'
import { Popup } from '../Popup/Popup'

export interface ResponsivePanelTrigger {
  'aria-controls': string
  'aria-expanded': boolean
  'aria-haspopup': 'dialog'
  'aria-label': string
  'onClick': () => void
}

export interface ResponsivePanelActions {
  close: () => void
}

const props = {
  title: {
    type: String,
    required: true,
  },
  placement: {
    type: String as PropType<PopupPlacement>,
    default: 'bottom-end',
  },
} as const

export type ResponsivePanelProps = ExtractPublicPropTypes<typeof props>

const desktopQuery = '(min-width: 40rem)'

/** An anchored composite panel that promotes to a Modal Drawer on compact viewports. */
export const ResponsivePanel = defineComponent({
  name: 'ResponsivePanel',

  props,

  slots: Object as SlotsType<{
    default?: (actions: ResponsivePanelActions) => VNodeChild
    target: (trigger: ResponsivePanelTrigger) => VNodeChild
  }>,

  setup(props, { slots }) {
    const anchor = shallowRef<HTMLElement>()
    const open = shallowRef(false)
    const desktop = shallowRef(globalThis.matchMedia?.(desktopQuery).matches ?? true)
    const id = `ui-responsive-panel-${useId()}`
    let media: MediaQueryList | undefined

    function close() {
      open.value = false
    }

    function toggle() {
      open.value = !open.value
    }

    function trigger(): ResponsivePanelTrigger {
      return {
        'aria-controls': id,
        'aria-expanded': open.value,
        'aria-haspopup': 'dialog',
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
        <span ref={anchor} class="inline-flex" data-ui-responsive-panel-trigger="">
          {slots.target(trigger())}
        </span>

        {desktop.value
          ? (
              <Popup
                open={open.value}
                anchor={anchor.value}
                placement={props.placement}
                role="dialog"
                aria-label={props.title}
                class="ui-responsive-panel__dropdown"
                data-ui-responsive-panel="dropdown"
                onUpdate:open={value => open.value = value}
              >
                <div id={id} class="ui-responsive-panel__content">
                  {slots.default?.({ close })}
                </div>
              </Popup>
            )
          : (
              <Drawer
                open={open.value}
                keepPreviousVisible
                label={props.title}
                placement="bottom"
                size="sm"
                class="ui-responsive-panel__drawer"
                data-ui-responsive-panel="drawer"
                onUpdate:open={value => open.value = value}
              >
                <section class="ui-responsive-panel__sheet">
                  <DrawerHeader><DrawerTitle>{props.title}</DrawerTitle></DrawerHeader>
                  <div id={id} class="ui-responsive-panel__content">
                    {slots.default?.({ close })}
                  </div>
                </section>
              </Drawer>
            )}
      </>
    )
  },
})
