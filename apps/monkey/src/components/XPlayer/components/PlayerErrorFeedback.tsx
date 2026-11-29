import type { PropType } from 'vue'
import { Button } from '@115master/ui'
import { defineComponent } from 'vue'
import { formatError } from '@/utils/errorFeedback'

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
    actionLabel: String,
    onAction: Function as PropType<() => void>,
  },
  setup(props) {
    const stopPlaybackShortcut = (event: KeyboardEvent) => event.stopPropagation()

    return () => {
      const hasPrimaryAction = Boolean(props.actionLabel && props.onAction)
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
              {hasPrimaryAction && (
                <p class="ui-text-muted mt-1 mb-0 text-sm leading-relaxed">视频尚未转码，加速转码后可切换转码流播放。</p>
              )}
            </div>
            {(hasPrimaryAction || props.onRetry) && (
              <div class="mt-3 flex flex-wrap items-center gap-2">
                {hasPrimaryAction && (
                  <Button
                    color="primary"
                    variant="soft"
                    size="sm"
                    class="pointer-coarse:min-h-11"
                    onClick={() => props.onAction?.()}
                  >
                    {props.actionLabel}
                  </Button>
                )}
                {props.onRetry && (
                  <Button
                    color={hasPrimaryAction ? 'default' : 'primary'}
                    variant={hasPrimaryAction ? 'ghost' : 'soft'}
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
