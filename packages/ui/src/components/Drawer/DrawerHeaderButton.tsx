import type { ButtonHTMLAttributes, ExtractPublicPropTypes, SlotsType, VNodeChild } from 'vue'
import { defineComponent, mergeProps, shallowRef } from 'vue'
import { Button } from '../Button/Button'
import { filled } from '../content'

const props = { label: String }

export type DrawerHeaderButtonProps = ExtractPublicPropTypes<typeof props> & ButtonHTMLAttributes

export interface DrawerHeaderButtonHandle {
  focus: (options?: FocusOptions) => void
}

export function defineDrawerHeaderButton({ name, modifier, iconPath }: {
  name: string
  modifier: 'back' | 'close'
  iconPath: string
}) {
  return defineComponent({
    name,

    inheritAttrs: false,

    props,
    __typeProps: {} as DrawerHeaderButtonProps,

    slots: Object as SlotsType<{
      default?: () => VNodeChild
    }>,

    setup(props, { attrs, expose, slots }) {
      const button = shallowRef<InstanceType<typeof Button>>()

      expose({
        focus(options?: FocusOptions) {
          button.value?.$el.focus(options)
        },
      } satisfies DrawerHeaderButtonHandle)

      return () => {
        const label = props.label?.trim() || undefined
        const ariaLabel = typeof attrs['aria-label'] === 'string'
          ? attrs['aria-label'].trim() || undefined
          : undefined
        const ariaLabelledBy = typeof attrs['aria-labelledby'] === 'string'
          ? attrs['aria-labelledby'].trim() || undefined
          : undefined
        const customContent = slots.default?.()

        if (!label && !ariaLabel && !ariaLabelledBy && !filled(customContent))
          throw new Error(`${name} requires an accessible label.`)

        return (
          <Button
            ref={button}
            {...mergeProps({ 'aria-label': label, 'title': label }, attrs, {
              class: `ui-drawer-header__button ui-drawer-header__${modifier}`,
            })}
            variant="ghost"
            shape="circle"
            size="sm"
          >
            {slots.default
              ? customContent
              : (
                  <svg viewBox="0 0 24 24" aria-hidden="true" data-ui-drawer-header-icon="">
                    <path d={iconPath} />
                  </svg>
                )}
          </Button>
        )
      }
    },
  })
}
