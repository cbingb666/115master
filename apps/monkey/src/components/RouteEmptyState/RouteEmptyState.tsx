import type { PropType } from 'vue'
import type { IconValue } from '@/icons'
import { Button, Empty } from '@115master/ui'
import { defineComponent, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { Icon } from '@/icons'

const PATH_MAX_LENGTH = 40
const PATH_HEAD_LENGTH = 25
const PATH_TAIL_LENGTH = 14

function elidePath(path: string) {
  const chars = Array.from(path)
  if (chars.length <= PATH_MAX_LENGTH)
    return path
  return `${chars.slice(0, PATH_HEAD_LENGTH).join('')}…${chars.slice(-PATH_TAIL_LENGTH).join('')}`
}

const RouteEmptyState = defineComponent({
  name: 'RouteEmptyState',

  props: {
    icon: {
      type: String as PropType<IconValue>,
      required: true,
    },
    title: {
      type: String,
      required: true,
    },
    description: String,
    path: String,
    primaryLabel: {
      type: String,
      required: true,
    },
    onPrimary: {
      type: Function as PropType<() => void>,
      required: true,
    },
    backLabel: {
      type: String,
      default: '返回上一页',
    },
  },

  setup(props) {
    const route = useRoute()
    const router = useRouter()
    const heading = ref<HTMLHeadingElement>()
    const canGoBack = ref(Boolean(router.options.history.state.back))

    watch(() => route.fullPath, () => {
      canGoBack.value = Boolean(router.options.history.state.back)
    })

    onMounted(() => {
      heading.value?.focus()
    })

    return () => {
      const path = props.path
      return (
        <Empty
          layout="page"
          title={props.title}
          description={props.description}
          v-slots={{
            icon: () => <Icon name={props.icon} size="custom" />,
            title: () => (
              <h1 ref={heading} tabindex={-1} class="m-0 text-base leading-snug font-medium text-balance outline-none">
                {props.title}
              </h1>
            ),
            default: path
              ? () => (
                  <code
                    title={path}
                    class="ui-text-muted inline-flex h-[30px] max-w-full min-w-0 items-center rounded-lg bg-(--ui-field-surface) px-3 font-mono text-xs font-medium"
                  >
                    <span class="min-w-0 truncate">{elidePath(path)}</span>
                  </code>
                )
              : undefined,
            actions: () => (
              <div class="mt-2.5 flex flex-wrap items-center justify-center gap-2">
                <Button color="primary" onClick={props.onPrimary}>
                  {props.primaryLabel}
                </Button>
                {canGoBack.value && (
                  <Button
                    variant="ghost"
                    class="ui-text-muted hover:text-base-content"
                    onClick={() => router.back()}
                  >
                    {props.backLabel}
                  </Button>
                )}
              </div>
            ),
          }}
        />
      )
    }
  },
})

export default RouteEmptyState
