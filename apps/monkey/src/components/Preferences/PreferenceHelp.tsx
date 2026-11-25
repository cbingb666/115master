import type { ResponsivePanelTrigger } from '@115master/ui'
import type { SlotsType, VNodeChild } from 'vue'
import { Button, ResponsivePanel } from '@115master/ui'
import { defineComponent } from 'vue'
import { I, Icon } from '@/icons'

export const PreferenceHelp = defineComponent({
  name: 'PreferenceHelp',

  props: {
    title: {
      type: String,
      required: true,
    },
    text: {
      type: String,
      default: undefined,
    },
  },

  slots: Object as SlotsType<{
    default?: () => VNodeChild
  }>,

  setup(props, { slots }) {
    return () => (
      <ResponsivePanel title={props.title} placement="bottom-start">
        {{
          target: (trigger: ResponsivePanelTrigger) => (
            <Button {...trigger} variant="ghost" size="xs" shape="circle" class="ui-text-muted">
              <Icon name={I.QA} size="sm" aria-hidden="true" />
            </Button>
          ),
          default: () => slots.default
            ? slots.default()
            : <p class="ui-text-muted p-3 text-sm whitespace-pre-line sm:max-w-72">{props.text}</p>,
        }}
      </ResponsivePanel>
    )
  },
})
