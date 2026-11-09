import { Button } from '@115master/ui'
import { defineComponent } from 'vue'
import { I, Icon } from '@/icons'
import { useCopy } from '@/pages/video/components/MovieInfo/hooks/useCopy'
import { clsx } from '@/utils/clsx'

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

    /** 样式常量定义 */
    const styles = clsx({
      button: 'transition-colors duration-200 ease-[var(--ui-ease-standard)]',
      text: 'text-xs whitespace-nowrap',
    })

    return () => (
      <Button
        color={isCopied.value ? 'primary' : 'neutral'}
        variant="ghost"
        size="xs"
        shape="circle"
        class={styles.button}
        onClick={handleCopy}
      >
        <Icon name={I.COPY} class="size-4" />
      </Button>
    )
  },
})
