import type { SegmentedControlOption } from '@115master/ui'
import type { PropType } from 'vue'
import type { TranscodePaymentMode, TranscodeSingleState } from '@/transcode'
import { Button, SegmentedControl } from '@115master/ui'
import { defineComponent } from 'vue'
import FileName from '@/components/FileName'
import { MAPLE_COIN_COST, MAPLE_COIN_RECHARGE_URL } from '@/transcode'

const MODE_OPTIONS = [
  { value: 'vip_push', label: 'VIP 加速' },
  { value: 'pay_push', label: '枫币加速' },
] as const satisfies readonly SegmentedControlOption<TranscodePaymentMode>[]

const MODE_DESCRIPTIONS: Record<TranscodePaymentMode, string> = {
  vip_push: '年费 VIP 及以上可用，免费提交',
  pay_push: `每次消耗 ${MAPLE_COIN_COST} 枫币`,
}

interface StatusMeta {
  key: 'checking' | 'pushing' | 'transcoded' | 'untranscoded'
  hint?: string
}

function getStatusMeta(state: TranscodeSingleState): StatusMeta {
  if (state.phase === 'done') {
    return {
      key: 'pushing',
      hint: '已提交加速转码，完成后可刷新播放或预览封面。',
    }
  }
  if (state.serverStatus === 'pushing') {
    return {
      key: 'pushing',
      hint: '该视频已在加速队列中，无需重复提交。',
    }
  }
  if (state.serverStatus === 'transcoded') {
    return {
      key: 'transcoded',
      hint: '该视频已完成转码，可直接播放。',
    }
  }
  if (state.checkingStatus && state.serverStatus === 'unknown') {
    return {
      key: 'checking',
      hint: '正在检查转码状态…',
    }
  }
  return {
    key: 'untranscoded',
  }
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
      const showModePicker = status.key === 'untranscoded'

      return (
        <div
          class="space-y-3 outline-none"
          tabindex={-1}
          data-transcode-dialog-root=""
          data-transcode-status={status.key}
        >
          <p class="text-base-content max-h-24 overflow-y-auto text-sm leading-5">
            <FileName name={props.state.target.name || '未命名视频'} lines={0} />
          </p>

          {showModePicker && (
            <div class="space-y-2">
              <SegmentedControl<TranscodePaymentMode>
                aria-label="加速方式"
                name="transcode-mode"
                options={MODE_OPTIONS}
                modelValue={props.state.mode}
                disabled={busy}
                onUpdate:modelValue={mode => props['onUpdate:mode']?.(mode)}
              />
              <p class="ui-text-muted text-xs leading-5">
                {MODE_DESCRIPTIONS[props.state.mode]}
              </p>
            </div>
          )}

          {status.hint && (
            <p class="ui-text-muted text-sm leading-5" role="status">
              {status.hint}
            </p>
          )}

          {props.state.feedback && (
            <p class="ui-text-error text-xs leading-5" role="alert">
              <span>{props.state.feedback.message}</span>
              {props.state.feedback.kind === 'insufficient-coins' && (
                <>
                  {' '}
                  <a
                    href={MAPLE_COIN_RECHARGE_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    class="link link-primary font-medium"
                  >
                    前往充值枫币
                  </a>
                </>
              )}
            </p>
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
      const status = getStatusMeta(props.state)
      if (status.key === 'pushing' || status.key === 'transcoded') {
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
            disabled={busy || status.key === 'checking'}
            onClick={props.onSubmit}
          >
            {submitLabel}
          </Button>
        </>
      )
    }
  },
})
