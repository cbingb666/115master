import type { ButtonProps } from '@115master/ui'
import type { PropType } from 'vue'
import { Button, Tooltip } from '@115master/ui'
import { defineComponent } from 'vue'
import { I, Icon } from '@/icons'

const FileNewFolderButton = defineComponent({
  name: 'FileNewFolderButton',
  props: {
    variant: {
      type: String as PropType<ButtonProps['variant']>,
      default: 'glass-floating',
    },
    onClick: {
      type: Function as PropType<() => void>,
      default: () => {},
    },
  },
  setup(props) {
    const handleClick = () => {
      props.onClick()
    }

    return () => (
      <Tooltip content="新建">
        <Button aria-label="新建文件夹" variant={props.variant} shape="circle" onClick={handleClick}>
          <Icon class="text-xl" name={I.NEW_FOLDER} />
        </Button>
      </Tooltip>
    )
  },
})

export default FileNewFolderButton
