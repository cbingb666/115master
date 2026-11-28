import type { PropType } from 'vue'
import type { TranscodeBatchChunkState, TranscodeBatchState } from '@/transcode'
import { Button, FieldGroup, FieldRow, Pill, StatusFeedback } from '@115master/ui'
import { defineComponent } from 'vue'
import { formatSkippedSummary, TRANSCODE_BATCH_LIMIT } from '@/transcode'

function renderChunkStatus(chunkState: TranscodeBatchChunkState) {
  switch (chunkState.kind) {
    case 'pending':
      return <Pill variant="soft" size="xs" class="ui-text-muted shrink-0">待提交</Pill>
    case 'running':
      return <Pill variant="soft" size="xs" class="bg-primary/15 text-primary shrink-0">提交中…</Pill>
    case 'succeeded':
      return <Pill variant="soft" size="xs" class="bg-success/15 text-success shrink-0">已提交</Pill>
    case 'failed':
      return (
        <span role="alert" class="ui-text-error max-w-[60%] text-right text-xs break-words">
          {chunkState.message}
        </span>
      )
    default: {
      const _exhaustive: never = chunkState
      return _exhaustive
    }
  }
}

export const BatchTranscodeContent = defineComponent({
  name: 'BatchTranscodeContent',
  props: {
    state: {
      type: Object as PropType<TranscodeBatchState>,
      required: true,
    },
  },
  setup(props) {
    return () => {
      const state = props.state
      const busy = state.phase === 'running'
      const skippedSummary = formatSkippedSummary(state.plan.skipped)

      return (
        <div class="flex flex-col gap-4" aria-busy={busy}>
          <FieldGroup>
            <FieldRow label="待加速视频" htmlFor={false}>
              {() => (
                <span class="text-sm font-medium tabular-nums">
                  {`${state.plan.eligible.length} 个`}
                </span>
              )}
            </FieldRow>
            {skippedSummary && (
              <FieldRow label="已自动跳过" htmlFor={false} align="start">
                {() => (
                  <span class="ui-text-muted text-right text-xs leading-5">
                    {skippedSummary}
                  </span>
                )}
              </FieldRow>
            )}
          </FieldGroup>

          {state.plan.eligible.length === 0
            ? (
                <StatusFeedback
                  status="info"
                  layout="compact"
                  message="所选文件均已转码或已在加速队列中"
                />
              )
            : (
                <>
                  <p class="ui-text-muted text-xs leading-5">
                    {state.plan.chunks.length > 1
                      ? `115 批量接口单次上限 ${TRANSCODE_BATCH_LIMIT} 个，将自动拆分为 ${state.plan.chunks.length} 批顺序提交。`
                      : '使用年费及以上 VIP 权益免费批量提交，不消耗枫币。'}
                  </p>

                  {state.phase !== 'ready' && (
                    <div class="flex flex-col gap-1.5" role="status" aria-live="polite">
                      <div class="flex items-center justify-between text-xs tabular-nums">
                        <span class="ui-text-muted">提交进度</span>
                        <span class="font-medium">{`${state.completedItems} / ${state.plan.eligible.length}`}</span>
                      </div>
                      <progress
                        class="progress progress-primary w-full"
                        aria-label="批量加速进度"
                        value={state.completedItems}
                        max={state.plan.eligible.length}
                      />
                    </div>
                  )}

                  <ul class="bg-base-200 divide-base-content/5 max-h-56 divide-y overflow-y-auto rounded-xl" aria-label="批次状态">
                    {state.plan.chunks.map((chunk, index) => (
                      <li key={index} class="flex items-center justify-between gap-3 px-4 py-2.5 text-xs">
                        <span class="shrink-0 font-medium tabular-nums">
                          {`第 ${index + 1} 批（${chunk.length} 个文件）`}
                        </span>
                        {renderChunkStatus(state.chunkStates[index] ?? { kind: 'pending' })}
                      </li>
                    ))}
                  </ul>

                  {state.phase === 'done' && (
                    <StatusFeedback
                      status="success"
                      layout="compact"
                      padded={false}
                      class="bg-success/10 rounded-xl p-3"
                      message={`已提交 ${state.submittedCount} 个视频加速转码`}
                    />
                  )}
                </>
              )}
        </div>
      )
    }
  },
})

export const BatchTranscodeActions = defineComponent({
  name: 'BatchTranscodeActions',
  props: {
    state: {
      type: Object as PropType<TranscodeBatchState>,
      required: true,
    },
  },
  emits: {
    close: () => true,
    submit: () => true,
    retry: () => true,
  },
  setup(props, { emit }) {
    return () => {
      const state = props.state
      const busy = state.phase === 'running'

      if (state.plan.eligible.length === 0 || state.phase === 'done') {
        return (
          <Button color="primary" onClick={() => emit('close')}>
            完成
          </Button>
        )
      }

      if (state.phase === 'partial-error') {
        return (
          <>
            <Button variant="ghost" onClick={() => emit('close')}>
              关闭
            </Button>
            <Button color="primary" onClick={() => emit('retry')}>
              重试剩余批次
            </Button>
          </>
        )
      }

      return (
        <>
          <Button variant="ghost" disabled={busy} onClick={() => emit('close')}>
            取消
          </Button>
          <Button
            color="primary"
            loading={busy}
            disabled={busy}
            onClick={() => emit('submit')}
          >
            {`开始批量加速（${state.plan.eligible.length} 个）`}
          </Button>
        </>
      )
    }
  },
})
