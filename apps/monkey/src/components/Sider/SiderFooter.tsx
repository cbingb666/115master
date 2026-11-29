import type { PropType } from 'vue'
import { Tooltip } from '@115master/ui'
import { defineComponent } from 'vue'
import { I, Icon } from '@/icons'
import SiderMenuButton from './SiderMenuButton'

const SiderFooter = defineComponent({
  name: 'SiderFooter',
  props: {
    beforeOpen: {
      type: Function as PropType<() => void | Promise<void>>,
      default: undefined,
    },
  },
  setup(props) {
    return () => (
      <div class="flex flex-none items-center justify-between gap-1">
        <Tooltip content="返回 115 官方页面" placement="top">
          <a
            class="btn ui-button btn-ghost btn-sm ui-text-muted gap-1 px-2 text-xs [@media(pointer:coarse)]:min-h-11"
            href="https://115.com/?cid=0&offset=0&mode=wangpan"
            aria-label="返回 115 官方页面"
          >
            <Icon name={I.LEFT} size="sm" class="shrink-0" aria-hidden="true" />
          </a>
        </Tooltip>
        <SiderMenuButton beforeOpen={props.beforeOpen} />
      </div>
    )
  },
})

export default SiderFooter
