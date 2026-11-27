import { Button } from '@115master/ui'
import { defineComponent } from 'vue'
import { I, Icon } from '@/icons'
import { useCopy } from '@/pages/video/components/MovieInfo/hooks/useCopy'

export default defineComponent({
  name: 'CopyButton',
  props: {
    text: { type: String, required: true },
    duration: { type: Number, default: 1200 },
  },
  setup(props) {
    const { isCopied, copyText } = useCopy(props.duration)

    async function handleCopy() {
      await copyText(props.text)
    }

    return () => (
      <Button
        color={isCopied.value ? 'success' : 'default'}
        variant={isCopied.value ? 'soft' : 'ghost'}
        size="xs"
        shape="circle"
        aria-label={isCopied.value ? '已复制' : '复制'}
        title={isCopied.value ? '已复制' : '复制'}
        class={[
          'transition-colors duration-200 ease-[var(--ui-ease-standard)]',
          !isCopied.value && 'text-base-content/70 hover:text-base-content',
        ]}
        onClick={handleCopy}
      >
        <Icon name={I.COPY} class="size-4" />
      </Button>
    )
  },
})
