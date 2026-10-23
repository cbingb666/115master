import type { ButtonProps } from '@115master/ui'
import type { PropType } from 'vue'
import { Button, ResponsiveMenu, Tooltip } from '@115master/ui'
import { defineComponent } from 'vue'
import { PAGINATION_DEFAULT_PAGE_SIZE_OPTIONS } from '@/constants'
import { I, Icon } from '@/icons'
import PageSizeOptions from './PageSizeOptions'

const FilePageSizeSelector = defineComponent({
  name: 'FilePageSizeSelector',
  props: {
    variant: {
      type: String as PropType<ButtonProps['variant']>,
      default: 'glass-floating',
    },
    currentPageSize: {
      type: Number,
      required: true,
    },
    options: {
      type: Array as PropType<readonly number[]>,
      default: () => PAGINATION_DEFAULT_PAGE_SIZE_OPTIONS,
    },
    onChangePageSize: {
      type: Function as PropType<(size: number) => void>,
      default: () => {},
    },
  },
  setup(props) {
    return () => (
      <ResponsiveMenu title="请选择页大小">
        {{
          target: (_props: object) => (
            <Tooltip content={`每页 ${props.currentPageSize} 项`}>
              <Button
                variant={props.variant}
                shape="circle"
                tabindex="0"
                {..._props}
                aria-label={`每页数量，当前${props.currentPageSize}项`}
              >
                <Icon class="text-2xl" name={I.DOCUMENT} />
              </Button>
            </Tooltip>
          ),
          default: () => (
            <PageSizeOptions
              currentPageSize={props.currentPageSize}
              options={props.options}
              onChangePageSize={props.onChangePageSize}
            />
          ),
        }}
      </ResponsiveMenu>
    )
  },
})

export default FilePageSizeSelector
