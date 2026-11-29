import type { PropType } from 'vue'
import type { XPlayerProps } from '../types'
import { Button, formatError } from '@115master/ui'
import { defineComponent } from 'vue'

function describeError(error: unknown): string {
  if (error instanceof Error)
    return error.stack || formatError(error)
  if (typeof MediaError !== 'undefined' && error instanceof MediaError)
    return [formatError(error), error.message].filter(Boolean).join('\n')
  return formatError(error) || '未知播放错误'
}

export default defineComponent({
  name: 'PlayerErrorFeedback',
  props: {
    error: { type: null as unknown as PropType<unknown>, required: true },
    onRetry: Function as PropType<() => void>,
    action: Object as PropType<XPlayerProps['sourceErrorAction']>,
  },
  setup(props) {
    const stopPlaybackShortcut = (event: KeyboardEvent) => event.stopPropagation()

    return () => {
      const action = props.action?.label ? props.action : undefined
      return (
        <div
          data-theme="dark"
          data-app-player-fatal-error=""
          class="player-backdrop ui-z-elevated pointer-events-none absolute inset-0 flex items-center justify-center p-4"
        >
          <div
            class="ui-surface-overlay rounded-field pointer-events-auto max-h-full w-full max-w-sm cursor-auto overflow-auto px-4 pt-4 pb-1.5 text-left"
            onKeydown={stopPlaybackShortcut}
            onKeyup={stopPlaybackShortcut}
          >
            <div role="alert" class="select-text">
              <h2 class="m-0 text-base font-semibold">无法播放此视频</h2>
              {action?.description && (
                <p class="ui-text-muted mt-1 mb-0 text-sm leading-relaxed">{action.description}</p>
              )}
            </div>
            {(action || props.onRetry) && (
              <div class="mt-3 flex flex-wrap items-center gap-2">
                {action && (
                  <Button
                    color="primary"
                    variant="soft"
                    size="sm"
                    class="pointer-coarse:min-h-11"
                    onClick={action.onClick}
                  >
                    {action.label}
                  </Button>
                )}
                {props.onRetry && (
                  <Button
                    color={action ? 'default' : 'primary'}
                    variant={action ? 'ghost' : 'soft'}
                    size="sm"
                    class="pointer-coarse:min-h-11"
                    onClick={() => props.onRetry?.()}
                  >
                    重试
                  </Button>
                )}
              </div>
            )}
            <details class="border-base-content/10 mt-3 border-t">
              <summary class="ui-text-muted hover:text-base-content focus-visible:outline-primary cursor-pointer rounded py-2 text-sm font-medium focus-visible:outline-2 focus-visible:-outline-offset-2 pointer-coarse:py-3">
                错误详情
              </summary>
              <pre class="ui-text-muted m-0 max-h-40 overflow-auto pt-1 pb-2 font-mono text-xs [overflow-wrap:anywhere] whitespace-pre-wrap select-text">{describeError(props.error)}</pre>
            </details>
          </div>
        </div>
      )
    }
  },
})
