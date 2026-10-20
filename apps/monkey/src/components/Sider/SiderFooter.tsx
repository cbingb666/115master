import type { PropType } from 'vue'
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
      <div class="-mx-1.5 flex items-center justify-between gap-2">
        <a
          class="btn ui-button btn-ghost btn-sm text-base-content/60 gap-1 px-1.5"
          href="https://115.com/?cid=0&offset=0&mode=wangpan"
          aria-label="返回 115 官方页面"
          title="返回 115 官方页面"
        >
          <Icon name={I.LEFT} size="sm" class="shrink-0" aria-hidden="true" />
          <span>115</span>
        </a>
        <SiderMenuButton beforeOpen={props.beforeOpen} />
      </div>
    )
  },
})

export default SiderFooter
