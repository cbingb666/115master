import { Button } from '@115master/ui'
import { defineComponent } from 'vue'
import { I, Icon } from '@/icons'
import { useCopy } from '@/pages/video/components/MovieInfo/hooks/useCopy'

export default defineComponent({
  name: 'CopyButton',
  props: {
    text: { type: String, required: true },
    duration: Number,
  },
  setup(props) {
    const { isCopied, copyText } = useCopy(props.duration)

    /** 处理复制按钮点击事件 */
    async function handleCopy() {
      await copyText(props.text)
    }

    return () => (
      <Button
        color={isCopied.value ? 'primary' : 'neutral'}
        variant="ghost"
        size="xs"
        shape="circle"
        class="transition-colors duration-200 ease-[var(--ui-ease-standard)]"
        onClick={handleCopy}
      >
        <Icon name={I.COPY} class="size-4" />
      </Button>
    )
  },
})
