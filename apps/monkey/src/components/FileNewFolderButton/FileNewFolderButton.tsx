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
      default: 'ghost',
    },
    size: String as PropType<ButtonProps['size']>,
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
      <Tooltip content="新建文件夹">
        <Button aria-label="新建文件夹" variant={props.variant} size={props.size} shape="circle" class="app-compact:size-11 pointer-coarse:size-11" onClick={handleClick}>
          <Icon class="text-xl" name={I.NEW_FOLDER} />
        </Button>
      </Tooltip>
    )
  },
})

export default FileNewFolderButton
