import type { SegmentedControlOption } from '@115master/ui'
import type { PropType } from 'vue'
import type {
  TranscodePaymentMode,
  TranscodeSingleServerStatus,
  TranscodeSingleState,
} from '@/transcode'
import {
  Button,
  FieldGroup,
  FieldRow,
  Pill,
  SegmentedControl,
  StatusFeedback,
  Switch,
} from '@115master/ui'
import { defineComponent } from 'vue'
import FileName from '@/components/FileName'
import {
  getSameDirBatchIds,
  MAPLE_COIN_COST,
  MAPLE_COIN_RECHARGE_URL,
  TRANSCODE_BATCH_LIMIT,
} from '@/transcode'

const MODE_OPTIONS: readonly SegmentedControlOption<TranscodePaymentMode>[] = [
  { value: 'vip_push', label: 'VIP 加速（免费）' },
  { value: 'pay_push', label: `枫币加速（${MAPLE_COIN_COST} 枫币）` },
]

function statusPillMeta(status: TranscodeSingleServerStatus): { label: string, toneClass: string } {
  switch (status) {
    case 'transcoded':
      return { label: '已转码', toneClass: 'bg-success/15 text-success' }
    case 'pushing':
      return { label: '加速中', toneClass: 'bg-primary/15 text-primary' }
    case 'untranscoded':
    case 'unknown':
      return { label: '未转码', toneClass: 'bg-warning/15 text-base-content' }
    default: {
      const _exhaustive: never = status
      return _exhaustive
    }
  }
}

export const SingleTranscodeContent = defineComponent({
  name: 'SingleTranscodeContent',
  props: {
    state: {
      type: Object as PropType<TranscodeSingleState>,
      required: true,
    },
  },
  emits: {
    'update:mode': (_mode: TranscodePaymentMode) => true,
    'update:includeSameDir': (_include: boolean) => true,
  },
  setup(props, { emit }) {
    return () => {
      const state = props.state
      const pill = statusPillMeta(state.serverStatus)
      const busy = state.phase === 'submitting'
      const candidateIds = getSameDirBatchIds(state.candidates, true)
      const showPaymentPicker = state.serverStatus !== 'transcoded' && state.serverStatus !== 'pushing'
      const showSameDirOption = state.serverStatus !== 'transcoded'
        && (state.serverStatus === 'pushing' || state.mode === 'vip_push')
      const sameDirDescription = state.candidates.kind === 'ready' && candidateIds.length < state.candidates.totalCount
        ? `同目录其余 ${state.candidates.totalCount} 个未转码视频，单次最多提交 ${TRANSCODE_BATCH_LIMIT} 个，本次顺带提交前 ${candidateIds.length} 个`
        : state.candidates.kind === 'ready'
          ? `同目录其余 ${state.candidates.totalCount} 个未转码视频将一并提交 VIP 加速`
          : undefined

      return (
        <div class="flex flex-col gap-4" aria-busy={busy}>
          <FieldGroup>
            <FieldRow label="目标视频" htmlFor={false} align="start">
              {() => (
                <div class="flex min-w-0 flex-1 flex-wrap items-center justify-end gap-2">
                  <FileName name={state.target.name} lines={2} class="min-w-0 text-right text-sm font-medium" />
                  <Pill variant="soft" size="xs" class={['shrink-0 font-medium', pill.toneClass]} data-transcode-status={state.serverStatus}>
                    {pill.label}
                  </Pill>
                </div>
              )}
            </FieldRow>
          </FieldGroup>

          {state.serverStatus === 'transcoded'
            ? (
                <StatusFeedback
                  status="success"
                  layout="compact"
                  message="该视频已完成转码"
                />
              )
            : (
                <>
                  {showPaymentPicker && (
                    <>
                      <SegmentedControl<TranscodePaymentMode, (typeof MODE_OPTIONS)[number]>
                        aria-label="加速方式"
                        class="w-full"
                        options={MODE_OPTIONS}
                        modelValue={state.mode}
                        disabled={busy || state.phase === 'done'}
                        onUpdate:modelValue={value => emit('update:mode', value)}
                      />

                      {state.mode === 'vip_push'
                        ? (
                            <p class="ui-text-muted text-xs leading-5">
                              使用年费及以上 VIP 权益免费提升转码优先级，完成后可生成封面与多档清晰度。
                            </p>
                          )
                        : (
                            <StatusFeedback
                              status="warning"
                              layout="compact"
                              padded={false}
                              class="bg-warning/10 rounded-xl p-3"
                              message={`确认后将扣除 ${MAPLE_COIN_COST} 枫币`}
                              description="若最终转码失败，所用枫币将于次日原路退回。"
                            />
                          )}
                    </>
                  )}

                  {state.checkingStatus && (
                    <p role="status" class="ui-text-muted text-xs leading-5">
                      正在核对视频当前转码状态…
                    </p>
                  )}

                  {state.serverStatus === 'pushing' && state.phase !== 'done' && (
                    <StatusFeedback
                      status="info"
                      layout="compact"
                      padded={false}
                      class="bg-primary/10 rounded-xl p-3"
                      message="当前视频已在云端加速队列中"
                    />
                  )}

                  {showSameDirOption && state.candidates.kind === 'loading' && (
                    <p role="status" class="ui-text-muted text-xs leading-5">
                      正在检查同目录待转码视频…
                    </p>
                  )}

                  {showSameDirOption && state.candidates.kind === 'ready' && candidateIds.length > 0 && (
                    <FieldGroup>
                      <FieldRow
                        label="顺便批量 VIP 加速同目录视频"
                        description={sameDirDescription}
                      >
                        {({ id, describedBy }: { id: string, describedBy?: string }) => (
                          <Switch
                            id={id}
                            size="sm"
                            aria-describedby={describedBy}
                            modelValue={state.includeSameDir}
                            disabled={busy || state.phase === 'done'}
                            onUpdate:modelValue={value => emit('update:includeSameDir', value)}
                          />
                        )}
                      </FieldRow>
                    </FieldGroup>
                  )}
                </>
              )}

          {state.feedback && (
            <div
              role="alert"
              class={[
                'rounded-xl p-3 text-xs leading-5',
                state.feedback.kind === 'partial-batch-error'
                  ? 'bg-warning/15 text-base-content'
                  : 'bg-error/10 ui-text-error',
              ]}
            >
              <p class="break-words">{state.feedback.message}</p>
              {state.feedback.kind === 'insufficient-coins' && (
                <a
                  href={MAPLE_COIN_RECHARGE_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  class="link mt-1.5 inline-block font-medium"
                >
                  前往充值枫币
                </a>
              )}
            </div>
          )}

          {state.phase === 'done' && !state.feedback && (
            <StatusFeedback
              status="success"
              layout="compact"
              padded={false}
              class="bg-success/10 rounded-xl p-3"
              message={`已提交 ${state.submittedCount} 个视频加速转码`}
            />
          )}
        </div>
      )
    }
  },
})

export const SingleTranscodeActions = defineComponent({
  name: 'SingleTranscodeActions',
  props: {
    state: {
      type: Object as PropType<TranscodeSingleState>,
      required: true,
    },
  },
  emits: {
    close: () => true,
    submit: () => true,
  },
  setup(props, { emit }) {
    return () => {
      const state = props.state
      const busy = state.phase === 'submitting'
      const effectiveVip = state.serverStatus === 'pushing' || state.mode === 'vip_push'
      const sameDirCount = effectiveVip
        ? getSameDirBatchIds(state.candidates, state.includeSameDir).length
        : 0
      const waitingCandidatesForPushed = state.serverStatus === 'pushing' && state.candidates.kind === 'loading'
      const doneOrNoAction = state.phase === 'done'
        || state.serverStatus === 'transcoded'
        || (state.serverStatus === 'pushing' && !waitingCandidatesForPushed && sameDirCount === 0)

      if (doneOrNoAction) {
        return (
          <Button color="primary" onClick={() => emit('close')}>
            完成
          </Button>
        )
      }

      const waitBeforePaid = state.mode === 'pay_push' && state.checkingStatus
      const submitDisabled = busy || waitBeforePaid || waitingCandidatesForPushed
      const primaryLabel = waitingCandidatesForPushed
        ? '检查同目录…'
        : state.serverStatus === 'pushing'
          ? `批量加速同目录 ${sameDirCount} 个`
          : state.mode === 'pay_push'
            ? `确认扣除 ${MAPLE_COIN_COST} 枫币`
            : sameDirCount > 0
              ? `加速共 ${sameDirCount + 1} 个视频`
              : '提交 VIP 加速'

      return (
        <>
          <Button variant="ghost" disabled={busy} onClick={() => emit('close')}>
            取消
          </Button>
          <Button
            color={state.serverStatus !== 'pushing' && state.mode === 'pay_push' ? 'warning' : 'primary'}
            loading={busy || waitingCandidatesForPushed}
            disabled={submitDisabled}
            onClick={() => emit('submit')}
          >
            {primaryLabel}
          </Button>
        </>
      )
    }
  },
})
