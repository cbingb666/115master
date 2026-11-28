import type { PropType } from 'vue'
import type { TaskStatusTone } from '@/components/TaskStatusBadge'
import type { TranscodePaymentMode, TranscodeSingleState } from '@/transcode'
import { Button, FieldGroup } from '@115master/ui'
import { defineComponent } from 'vue'
import FileName from '@/components/FileName'
import TaskStatusBadge from '@/components/TaskStatusBadge'
import { I, Icon } from '@/icons'
import { MAPLE_COIN_COST, MAPLE_COIN_RECHARGE_URL } from '@/transcode'

interface ModeOption {
  value: TranscodePaymentMode
  title: string
  description: string
}

const MODE_OPTIONS: readonly ModeOption[] = [
  {
    value: 'vip_push',
    title: 'VIP 加速',
    description: '年费 VIP 及以上可用，免费提交',
  },
  {
    value: 'pay_push',
    title: '枫币加速',
    description: `每次消耗 ${MAPLE_COIN_COST} 枫币`,
  },
] as const

interface StatusMeta {
  key: 'checking' | 'pushing' | 'transcoded' | 'untranscoded'
  label: string
  tone: TaskStatusTone
  hint?: string
}

function getStatusMeta(state: TranscodeSingleState): StatusMeta {
  if (state.phase === 'done') {
    return {
      key: 'pushing',
      label: '加速中',
      tone: 'primary',
      hint: '已提交加速转码，云端完成后可刷新播放或预览封面。',
    }
  }
  if (state.serverStatus === 'pushing') {
    return {
      key: 'pushing',
      label: '加速中',
      tone: 'primary',
      hint: '该视频已在加速队列中，无需重复提交。',
    }
  }
  if (state.serverStatus === 'transcoded') {
    return {
      key: 'transcoded',
      label: '已转码',
      tone: 'success',
      hint: '该视频已完成转码，可直接播放。',
    }
  }
  if (state.checkingStatus && state.serverStatus === 'unknown') {
    return {
      key: 'checking',
      label: '检查中',
      tone: 'neutral',
      hint: '正在检查云端转码状态…',
    }
  }
  return {
    key: 'untranscoded',
    label: '未转码',
    tone: 'warning',
  }
}

function isFinishedState(state: TranscodeSingleState): boolean {
  return state.phase === 'done'
    || state.serverStatus === 'pushing'
    || state.serverStatus === 'transcoded'
}

export const SingleTranscodeContent = defineComponent({
  name: 'SingleTranscodeContent',
  props: {
    'state': {
      type: Object as PropType<TranscodeSingleState>,
      required: true,
    },
    'onUpdate:mode': {
      type: Function as PropType<(mode: TranscodePaymentMode) => void>,
      default: undefined,
    },
  },
  setup(props) {
    return () => {
      const status = getStatusMeta(props.state)
      const busy = props.state.phase === 'submitting'
      const showModePicker = !isFinishedState(props.state) && status.key !== 'checking'

      return (
        <div
          class="space-y-4 outline-none"
          tabindex={-1}
          data-transcode-dialog-root=""
        >
          <dl class="space-y-1">
            <div class="flex items-center justify-between gap-2">
              <dt class="ui-text-muted text-xs">视频</dt>
              <dd>
                <TaskStatusBadge tone={status.tone} data-transcode-status={status.key}>
                  {status.label}
                </TaskStatusBadge>
              </dd>
            </div>
            <dd class="app-file-name-wrap text-sm leading-5">
              <FileName name={props.state.target.name || '未命名视频'} />
            </dd>
          </dl>

          {showModePicker && (
            <FieldGroup title="加速方式" label="加速方式">
              <div class="divide-base-content/6 divide-y" role="radiogroup" aria-label="加速方式">
                {MODE_OPTIONS.map((option, index) => {
                  const selected = props.state.mode === option.value
                  return (
                    <label
                      key={option.value}
                      class={[
                        'has-[:focus-visible]:outline-primary -mx-3 flex cursor-pointer items-center justify-between gap-3 px-3 py-2.5 transition-colors ease-[var(--ui-ease-standard)] has-[:focus-visible]:outline-2 has-[:focus-visible]:-outline-offset-2 motion-reduce:transition-none',
                        index === 0 && 'rounded-t-xl sm:rounded-t-lg',
                        index === MODE_OPTIONS.length - 1 && 'rounded-b-xl sm:rounded-b-lg',
                        selected ? 'bg-(--ui-field-muted)/60' : 'hover:bg-(--ui-field-muted)',
                        busy && 'cursor-not-allowed opacity-60',
                      ]}
                    >
                      <input
                        type="radio"
                        name="transcode-mode"
                        value={option.value}
                        checked={selected}
                        disabled={busy}
                        class="sr-only"
                        onChange={() => props['onUpdate:mode']?.(option.value)}
                      />
                      <span class="min-w-0 flex-1">
                        <span class="text-base-content block text-sm font-medium">{option.title}</span>
                        <span class="ui-text-muted mt-0.5 block text-xs leading-5">{option.description}</span>
                      </span>
                      <Icon
                        name={I.CHECK}
                        size="sm"
                        class={[
                          'shrink-0 transition-opacity ease-[var(--ui-ease-standard)] motion-reduce:transition-none',
                          selected ? 'text-primary opacity-100' : 'opacity-0',
                        ]}
                        aria-hidden="true"
                      />
                    </label>
                  )
                })}
              </div>
            </FieldGroup>
          )}

          {status.hint && (
            <p class="ui-text-muted text-xs leading-5" role="status">
              {status.hint}
            </p>
          )}

          {props.state.feedback && (
            <div class="bg-error/10 ui-text-error rounded-xl px-3 py-2 text-xs leading-5 sm:rounded-lg" role="alert">
              <p>{props.state.feedback.message}</p>
              {props.state.feedback.kind === 'insufficient-coins' && (
                <p class="mt-1">
                  <a
                    href={MAPLE_COIN_RECHARGE_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    class="link link-primary font-medium"
                  >
                    前往充值枫币
                  </a>
                </p>
              )}
            </div>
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
    onClose: {
      type: Function as PropType<() => void>,
      required: true,
    },
    onSubmit: {
      type: Function as PropType<() => void>,
      required: true,
    },
  },
  setup(props) {
    return () => {
      if (isFinishedState(props.state)) {
        return (
          <Button
            color="primary"
            variant="solid"
            class="sm:rounded-lg"
            onClick={props.onClose}
          >
            完成
          </Button>
        )
      }

      const busy = props.state.phase === 'submitting'
      const checking = props.state.checkingStatus && props.state.serverStatus === 'unknown'
      const submitLabel = props.state.mode === 'pay_push'
        ? `扣除 ${MAPLE_COIN_COST} 枫币`
        : '提交加速'

      return (
        <>
          <Button
            variant="ghost"
            class="sm:rounded-lg"
            disabled={busy}
            onClick={props.onClose}
          >
            取消
          </Button>
          <Button
            color="primary"
            variant="solid"
            class="sm:rounded-lg"
            loading={busy}
            disabled={busy || checking}
            onClick={props.onSubmit}
          >
            {submitLabel}
          </Button>
        </>
      )
    }
  },
})
