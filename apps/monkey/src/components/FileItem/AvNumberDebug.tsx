import { identifyMedia } from '@115master/movie-code'
import { computed, defineComponent } from 'vue'
import { useDebugMode } from '@/hooks/useDebugMode'

export default defineComponent({
  name: 'AvNumberDebug',
  props: {
    filename: { type: String, required: true },
  },
  setup(props) {
    const enabled = useDebugMode()
    const result = computed(() => {
      if (!enabled.value)
        return null
      try {
        const number = identifyMedia({ filename: props.filename }).code
        return number
          ? { state: 'number', text: `番号：${number}` }
          : { state: 'empty', text: '番号：未识别' }
      }
      catch {
        return { state: 'error', text: '番号：提取失败' }
      }
    })

    return () => result.value && (
      <span
        data-app-av-number-debug={result.value.state}
        class={['max-w-full min-w-0 truncate align-middle font-mono text-xs leading-4', result.value.state === 'error' ? 'text-error' : 'ui-text-muted']}
        title={result.value.text}
      >
        {result.value.text}
      </span>
    )
  },
})
