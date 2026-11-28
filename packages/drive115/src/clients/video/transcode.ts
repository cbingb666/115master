import type { Drive115Response } from '../../core/response.ts'
import type { TranscodeSubmission } from './res.ts'
import { TRANSCODE_INSUFFICIENT_COINS_CODE } from './constant.ts'

export type TranscodeSubmissionOutcome
  = | { kind: 'ok' }
    | { kind: 'insufficient-coins', message: string }
    | { kind: 'rejected', message: string }

export function classifyTranscodeSubmission(
  response: Pick<Drive115Response<TranscodeSubmission>, 'state' | 'code' | 'message' | 'msg' | 'msg_code'>,
): TranscodeSubmissionOutcome {
  if (response.state)
    return { kind: 'ok' }

  const rawCode = response.msg_code !== undefined
    && response.msg_code !== null
    && response.msg_code !== ''
    && response.msg_code !== 0
    ? response.msg_code
    : response.code
  const message = (typeof response.message === 'string' && response.message.trim())
    || (typeof response.msg === 'string' && response.msg.trim())
    || ''

  if (rawCode !== undefined && rawCode !== null && Number(rawCode) === TRANSCODE_INSUFFICIENT_COINS_CODE) {
    return {
      kind: 'insufficient-coins',
      message: message || '枫币余额不足，请充值后重试',
    }
  }

  return {
    kind: 'rejected',
    message: message || '提交加速转码失败，请稍后重试',
  }
}
