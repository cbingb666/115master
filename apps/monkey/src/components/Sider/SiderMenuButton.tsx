import type { PropType } from 'vue'
import { Button, Tooltip } from '@115master/ui'
import { defineComponent } from 'vue'
import { useRoute } from 'vue-router'
import { usePreferencesDialog } from '@/components/Preferences'
import { I, Icon } from '@/icons'

const SiderMenuButton = defineComponent({
  name: 'SiderMenuButton',
  props: {
    beforeOpen: {
      type: Function as PropType<() => void | Promise<void>>,
      default: undefined,
    },
  },
  setup(props) {
    const open = usePreferencesDialog()
    const route = useRoute()

    async function show() {
      await props.beforeOpen?.()
      open(route?.name === 'library' || route?.name === 'library-film' ? ['library'] : null)
    }

    return () => (
      <Tooltip content="偏好设置" placement="top">
        <Button
          variant="ghost"
          size="sm"
          aria-label="偏好设置"
          class="ui-text-muted gap-1 px-2 text-xs [@media(pointer:coarse)]:min-h-11"
          onClick={show}
        >
          <Icon name={I.SETTINGS} size="sm" aria-hidden="true" />
        </Button>
      </Tooltip>
    )
  },
})

export default SiderMenuButton
