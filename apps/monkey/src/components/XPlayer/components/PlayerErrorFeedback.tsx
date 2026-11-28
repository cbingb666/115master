import type { PropType } from 'vue'
import { Button, StatusFeedback } from '@115master/ui'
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
        <div data-app-player-fatal-error="" class="player-backdrop ui-z-elevated pointer-events-none absolute inset-0 flex items-center justify-center p-4">
          <div class="ui-surface-overlay rounded-box pointer-events-auto max-h-full w-full max-w-md overflow-auto p-4" onKeydown={stopPlaybackShortcut} onKeyup={stopPlaybackShortcut}>
            <StatusFeedback
              class="text-inherit"
              status="error"
              layout="panel"
              message="无法播放此视频"
              description={hasPrimaryAction ? '当前原画无法直接播放，提交加速转码后可使用兼容性更好的 HLS 转码流播放。' : undefined}
              retryLabel={!hasPrimaryAction && props.onRetry ? '重试' : undefined}
              onRetry={!hasPrimaryAction ? props.onRetry : undefined}
            >
              {{
                ...(hasPrimaryAction
                  ? {
                      actions: () => (
                        <>
                          <Button
                            color="primary"
                            size="sm"
                            class="pointer-coarse:min-h-11"
                            onClick={() => props.onAction?.()}
                          >
                            {props.actionLabel}
                          </Button>
                          {props.onRetry && (
                            <Button
                              variant="soft"
                              size="sm"
                              class="pointer-coarse:min-h-11"
                              onClick={() => props.onRetry?.()}
                            >
                              重试
                            </Button>
                          )}
                        </>
                      ),
                    }
                  : {}),
                detail: () => (
                  <details class="w-full px-2 text-left">
                    <summary class="cursor-pointer py-1 text-center text-xs opacity-75">错误详情</summary>
                    <pre class="max-h-40 overflow-auto pt-1 pb-2 text-xs break-all whitespace-pre-wrap select-text">{describeError(props.error)}</pre>
                  </details>
                ),
              }}
            </StatusFeedback>
          </div>
        </div>
      )
    }
  },
})
