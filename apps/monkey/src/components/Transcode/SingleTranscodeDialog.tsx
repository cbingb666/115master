import type { PropType, VNodeChild } from 'vue'
import type { IconValue } from '@/icons'
import type {
  TranscodePaymentMode,
  TranscodeSingleServerStatus,
  TranscodeSingleState,
} from '@/transcode'
import { Button } from '@115master/ui'
import { format } from '@115master/utils'
import { defineComponent, useId } from 'vue'
import FileName from '@/components/FileName'
import { I, Icon } from '@/icons'
import {
  MAPLE_COIN_COST,
  MAPLE_COIN_RECHARGE_URL,
} from '@/transcode'

interface StatusPresentation {
  label: string
  metaHint: string
  pillClass: string
  iconContainerClass: string
  icon: IconValue
  pulseDot: boolean
}

function resolveStatusPresentation(status: TranscodeSingleServerStatus): StatusPresentation {
  switch (status) {
    case 'transcoded':
      return {
        label: '已转码',
        metaHint: '已生成封面与多档清晰度',
        pillClass: 'bg-success/16 text-[color-mix(in_oklab,var(--color-success)_60%,var(--color-base-content))]',
        iconContainerClass: 'bg-success/16 text-[color-mix(in_oklab,var(--color-success)_60%,var(--color-base-content))]',
        icon: I.CHECK,
        pulseDot: false,
      }
    case 'pushing':
      return {
        label: '加速中',
        metaHint: '云端转码队列处理中',
        pillClass: 'bg-primary/15 text-[color-mix(in_oklab,var(--color-primary)_78%,var(--color-base-content))]',
        iconContainerClass: 'bg-primary/14 text-primary',
        icon: I.TRANSCODE,
        pulseDot: true,
      }
    case 'untranscoded':
    case 'unknown':
      return {
        label: '未转码',
        metaHint: '尚未生成封面与多档清晰度',
        pillClass: 'bg-warning/16 text-[color-mix(in_oklab,var(--color-warning)_62%,var(--color-base-content))]',
        iconContainerClass: 'bg-base-content/7 ui-text-muted',
        icon: I.FILE_VIDEO,
        pulseDot: false,
      }
    default: {
      const _exhaustive: never = status
      return _exhaustive
    }
  }
}

interface ChannelOption {
  value: TranscodePaymentMode
  title: string
  price: string
  description: string
  selectedCardClass: string
  selectedDotClass: string
  dotInnerClass: string
  priceClass: string
}

const CHANNEL_OPTIONS: readonly ChannelOption[] = [
  {
    value: 'vip_push',
    title: 'VIP 加速',
    price: '免费 · 年费及以上 VIP',
    description: '免费提升转码优先级，完成后自动生成封面与多档清晰度。',
    selectedCardClass: 'border-primary bg-primary/7',
    selectedDotClass: 'border-primary bg-primary',
    dotInnerClass: 'bg-primary-content',
    priceClass: 'text-[color-mix(in_oklab,var(--color-primary)_78%,var(--color-base-content))]',
  },
  {
    value: 'pay_push',
    title: '枫币加速',
    price: `${MAPLE_COIN_COST} 枫币 / 次`,
    description: '单次加速当前视频，若最终转码失败次日原路退回。',
    selectedCardClass: 'border-warning bg-warning/9',
    selectedDotClass: 'border-warning bg-warning',
    dotInnerClass: 'bg-warning-content',
    priceClass: 'text-[color-mix(in_oklab,var(--color-warning)_62%,var(--color-base-content))]',
  },
]

type NoticeTone = 'info' | 'warning' | 'success' | 'error'

const NOTICE_STYLES: Record<NoticeTone, {
  container: string
  icon: string
  title: string
}> = {
  info: {
    container: 'bg-primary/8 border-primary/18',
    icon: 'text-primary',
    title: 'text-base-content',
  },
  warning: {
    container: 'bg-warning/10 border-warning/25',
    icon: 'text-[color-mix(in_oklab,var(--color-warning)_62%,var(--color-base-content))]',
    title: 'text-base-content',
  },
  success: {
    container: 'bg-success/11 border-success/24',
    icon: 'text-[color-mix(in_oklab,var(--color-success)_60%,var(--color-base-content))]',
    title: 'text-base-content',
  },
  error: {
    container: 'bg-error/10 border-error/24',
    icon: 'ui-text-error',
    title: 'ui-text-error',
  },
}

interface NoticeBannerOptions {
  tone: NoticeTone
  role?: 'status' | 'alert'
  icon: IconValue
  title: string
  description?: string
  extra?: VNodeChild
}

function renderNoticeBanner(options: NoticeBannerOptions) {
  const styles = NOTICE_STYLES[options.tone]
  return (
    <div
      role={options.role}
      class={['flex items-start gap-2.5 rounded-xl border px-3.5 py-2.5 text-xs leading-5', styles.container]}
    >
      <Icon name={options.icon} size="sm" class={['mt-0.5 shrink-0', styles.icon]} aria-hidden="true" />
      <div class="flex min-w-0 flex-1 flex-col gap-0.5">
        <p class={['font-semibold break-words', styles.title]}>{options.title}</p>
        {options.description && (
          <p class="ui-text-muted break-words">{options.description}</p>
        )}
        {options.extra}
      </div>
    </div>
  )
}

function formatSubjectMeta(state: TranscodeSingleState, statusHint: string): string {
  const parts: string[] = []
  if (state.target.size && state.target.size > 0)
    parts.push(format.fileSize(state.target.size))
  const ext = state.target.extension?.replace(/^\./, '').trim()
  if (ext)
    parts.push(ext.toUpperCase())
  parts.push(statusHint)
  return parts.join(' · ')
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
  },
  setup(props, { emit }) {
    const modeGroupName = `transcode-mode-${useId()}`

    return () => {
      const state = props.state
      const status = resolveStatusPresentation(state.serverStatus)
      const busy = state.phase === 'submitting'
      const showChannelPicker = state.serverStatus !== 'transcoded'
        && state.serverStatus !== 'pushing'
        && state.phase !== 'done'
      const metaLine = formatSubjectMeta(state, status.metaHint)

      return (
        <div
          data-transcode-dialog-root=""
          tabindex={-1}
          class="flex flex-col gap-3.5 focus:outline-none"
          aria-busy={busy}
        >
          <div class="border-base-content/6 flex items-start gap-3 rounded-xl border bg-[color-mix(in_oklab,var(--ui-field-surface)_50%,var(--ui-surface-bg,var(--color-base-100)))] px-3.5 py-3">
            <div class={['flex size-10 shrink-0 items-center justify-center rounded-lg', status.iconContainerClass]}>
              <Icon name={status.icon} size="md" aria-hidden="true" />
            </div>
            <div class="flex min-w-0 flex-1 flex-col gap-0.5">
              <FileName name={state.target.name} lines={2} class="text-base-content text-sm leading-5 font-semibold" />
              <p class="ui-text-muted text-xs leading-4.5 tabular-nums">
                {metaLine}
              </p>
            </div>
            <span
              data-transcode-status={state.serverStatus}
              class={['inline-flex h-5.5 shrink-0 items-center gap-1 rounded-full px-2 text-[11px] font-semibold whitespace-nowrap', status.pillClass]}
            >
              {status.pulseDot && (
                <span class="bg-primary size-1.5 rounded-full motion-safe:animate-pulse" aria-hidden="true" />
              )}
              {status.label}
            </span>
          </div>

          {showChannelPicker && (
            <>
              <div role="radiogroup" aria-label="加速方式" class="grid grid-cols-2 gap-2.5">
                {CHANNEL_OPTIONS.map((option) => {
                  const selected = state.mode === option.value
                  return (
                    <label
                      key={option.value}
                      class={[
                        'has-[:focus-visible]:outline-primary relative flex flex-col gap-1.5 rounded-xl border-[1.5px] px-3.5 py-3 text-left transition-colors ease-[var(--ui-ease-standard)] has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 motion-reduce:transition-none',
                        busy ? 'cursor-not-allowed opacity-60' : 'cursor-pointer',
                        selected
                          ? option.selectedCardClass
                          : 'border-base-content/10 hover:border-base-content/24 bg-[color-mix(in_oklab,var(--ui-field-surface)_50%,var(--ui-surface-bg,var(--color-base-100)))]',
                      ]}
                    >
                      <input
                        type="radio"
                        name={modeGroupName}
                        value={option.value}
                        checked={selected}
                        disabled={busy}
                        class="sr-only"
                        onChange={() => emit('update:mode', option.value)}
                      />
                      <span class="flex items-center justify-between gap-2">
                        <span class="text-base-content text-[13.5px] font-semibold">{option.title}</span>
                        <span
                          aria-hidden="true"
                          class={[
                            'inline-flex size-4 shrink-0 items-center justify-center rounded-full border-[1.5px] transition-colors ease-[var(--ui-ease-standard)] motion-reduce:transition-none',
                            selected ? option.selectedDotClass : 'border-base-content/26',
                          ]}
                        >
                          {selected && <span class={['size-1.5 rounded-full', option.dotInnerClass]} />}
                        </span>
                      </span>
                      <span class={['text-xs font-semibold tabular-nums', option.priceClass]}>
                        {option.price}
                      </span>
                      <span class="ui-text-muted text-xs leading-4.5">
                        {option.description}
                      </span>
                    </label>
                  )
                })}
              </div>

              {state.mode === 'vip_push'
                ? renderNoticeBanner({
                    tone: 'info',
                    icon: I.TOAST_INFO,
                    title: '使用年费及以上 VIP 权益免费加速',
                    description: '提交后在 115 云端队列处理，可直接关闭窗口继续浏览。',
                  })
                : renderNoticeBanner({
                    tone: 'warning',
                    icon: I.TOAST_WARNING,
                    title: `确认后将立即扣除 ${MAPLE_COIN_COST} 枫币`,
                    description: '仅加速当前视频，若最终转码失败，所用枫币将于次日原路退回。',
                  })}
            </>
          )}

          {state.checkingStatus && (
            <p role="status" class="ui-text-muted text-xs leading-5">
              正在核对视频当前转码状态…
            </p>
          )}

          {state.serverStatus === 'pushing' && state.phase !== 'done' && renderNoticeBanner({
            tone: 'info',
            role: 'status',
            icon: I.TOAST_INFO,
            title: '当前视频已在云端加速队列中',
            description: '转码进行期间无需重复提交，完成后将自动生成封面与清晰度。',
          })}

          {state.serverStatus === 'transcoded' && renderNoticeBanner({
            tone: 'success',
            role: 'status',
            icon: I.CHECK,
            title: '该视频已完成云端转码',
            description: '已支持预览缩略图与多档清晰度切换，无需重复提交。',
          })}

          {state.phase === 'done' && !state.feedback && renderNoticeBanner({
            tone: 'success',
            role: 'status',
            icon: I.CHECK,
            title: '已提交加速转码',
            description: '云端转码完成后，列表封面、悬停预览图与多档清晰度将自动生效。',
          })}

          {state.feedback && renderNoticeBanner({
            tone: 'error',
            role: 'alert',
            icon: I.STATUS_ERROR,
            title: state.feedback.message,
            extra: state.feedback.kind === 'insufficient-coins'
              ? (
                  <a
                    href={MAPLE_COIN_RECHARGE_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    class="bg-base-content/8 hover:bg-base-content/14 text-base-content focus-visible:outline-primary mt-1.5 inline-flex w-fit items-center rounded-full px-2.5 py-1 text-xs font-medium transition-colors ease-[var(--ui-ease-standard)] focus:outline-none focus-visible:outline-2"
                  >
                    前往充值枫币
                  </a>
                )
              : undefined,
          })}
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
      const doneOrNoAction = state.phase === 'done'
        || state.serverStatus === 'transcoded'
        || state.serverStatus === 'pushing'

      if (doneOrNoAction) {
        return (
          <Button color="primary" onClick={() => emit('close')}>
            完成
          </Button>
        )
      }

      const waitBeforePaid = state.mode === 'pay_push' && state.checkingStatus
      const submitDisabled = busy || waitBeforePaid
      const primaryLabel = state.mode === 'pay_push'
        ? `确认扣除 ${MAPLE_COIN_COST} 枫币`
        : '提交 VIP 加速'

      return (
        <>
          <Button variant="ghost" disabled={busy} onClick={() => emit('close')}>
            取消
          </Button>
          <Button
            color={state.mode === 'pay_push' ? 'warning' : 'primary'}
            loading={busy}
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
