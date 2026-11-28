import type {
  TranscodeApi,
  TranscodeFeedback,
  TranscodePaymentMode,
  TranscodeSingleTarget,
} from './model'
import { reactive } from 'vue'
import {
  classifySubmissionResponse,
  isAbortError,
  toErrorMessage,
} from './model'
import { isTranscodePushed, markTranscodePushed, unmarkTranscodePushed } from './registry'

export type TranscodeSingleServerStatus = 'unknown' | 'untranscoded' | 'pushing' | 'transcoded'

export interface TranscodeSingleState {
  phase: 'ready' | 'submitting' | 'done'
  target: TranscodeSingleTarget
  mode: TranscodePaymentMode
  serverStatus: TranscodeSingleServerStatus
  checkingStatus: boolean
  feedback: TranscodeFeedback | undefined
  submitted: boolean
}

export interface SingleTranscodeController {
  readonly state: TranscodeSingleState
  init: () => Promise<void>
  setMode: (mode: TranscodePaymentMode) => void
  submit: () => Promise<void>
  dispose: () => void
}

function resolveInitialStatus(target: TranscodeSingleTarget): TranscodeSingleServerStatus {
  if (target.alreadyTranscoded)
    return 'transcoded'
  if (target.alreadyPushing || isTranscodePushed(target))
    return 'pushing'
  return 'unknown'
}

export function createSingleTranscodeController(
  target: TranscodeSingleTarget,
  api: TranscodeApi,
): SingleTranscodeController {
  const abortController = new AbortController()
  const { signal } = abortController
  let statusCheckPromise: Promise<TranscodeSingleServerStatus> | undefined
  let submitStarted = false

  const state = reactive<TranscodeSingleState>({
    phase: 'ready',
    target: { ...target },
    mode: 'vip_push',
    serverStatus: resolveInitialStatus(target),
    checkingStatus: false,
    feedback: undefined,
    submitted: false,
  })

  function ensureStatusCheck(): Promise<TranscodeSingleServerStatus> {
    if (statusCheckPromise)
      return statusCheckPromise
    if (!state.target.pickcode || state.serverStatus === 'transcoded')
      return Promise.resolve(state.serverStatus)

    state.checkingStatus = true
    const run = (async (): Promise<TranscodeSingleServerStatus> => {
      try {
        const info = await api.getFilesVideo({
          pickcode: state.target.pickcode,
          share_id: '0',
          local: '1',
        }, signal)
        if (signal.aborted)
          return state.serverStatus
        if (info.state) {
          if (!state.target.sha1 && info.sha1)
            state.target.sha1 = info.sha1
          if (!state.target.fileId && info.file_id)
            state.target.fileId = info.file_id
          if (!state.target.size && info.file_size) {
            const parsedSize = Number(info.file_size)
            if (Number.isFinite(parsedSize) && parsedSize > 0)
              state.target.size = parsedSize
          }
          if (!submitStarted && !state.submitted && state.phase !== 'done') {
            if (info.file_status === 1) {
              state.serverStatus = 'transcoded'
              unmarkTranscodePushed([state.target])
            }
            else if (info.video_push_state) {
              state.serverStatus = 'pushing'
              state.mode = 'vip_push'
              markTranscodePushed([state.target])
            }
            else if (info.file_status === 0) {
              state.serverStatus = 'untranscoded'
            }
          }
        }
      }
      catch (cause) {
        if (isAbortError(cause, signal))
          return state.serverStatus
      }
      finally {
        statusCheckPromise = undefined
        if (!signal.aborted)
          state.checkingStatus = false
      }
      return state.serverStatus
    })()

    statusCheckPromise = run
    return run
  }

  async function init(): Promise<void> {
    if (signal.aborted)
      return

    state.serverStatus = resolveInitialStatus(state.target)
    if (state.serverStatus === 'transcoded' || !state.target.pickcode)
      return

    if (state.serverStatus === 'unknown' || !state.target.sha1)
      await ensureStatusCheck()
  }

  function setMode(mode: TranscodePaymentMode): void {
    if (state.phase !== 'ready' || state.serverStatus === 'pushing' || state.serverStatus === 'transcoded')
      return
    state.mode = mode
    state.feedback = undefined
  }

  async function submit(): Promise<void> {
    if (
      signal.aborted
      || state.phase !== 'ready'
      || state.serverStatus === 'transcoded'
      || state.serverStatus === 'pushing'
    ) {
      return
    }

    if (!state.target.pickcode) {
      state.feedback = { kind: 'error', message: '缺少视频提取码，无法提交加速转码' }
      return
    }

    state.feedback = undefined

    let currentStatus: TranscodeSingleServerStatus = state.serverStatus
    if (currentStatus === 'unknown' || statusCheckPromise || !state.target.sha1) {
      state.phase = 'submitting'
      currentStatus = await ensureStatusCheck()
      if (signal.aborted)
        return
      if (currentStatus === 'transcoded' || currentStatus === 'pushing') {
        state.phase = 'ready'
        return
      }
    }

    if (!state.target.sha1) {
      state.feedback = { kind: 'error', message: '未能获取视频校验信息（SHA1），请稍后重试' }
      state.phase = 'ready'
      return
    }

    submitStarted = true
    state.phase = 'submitting'
    try {
      const response = await api.accelerateTranscode({
        op: state.mode,
        pickcode: state.target.pickcode,
        sha1: state.target.sha1,
      }, signal)
      if (signal.aborted)
        return

      const outcome = classifySubmissionResponse(response)
      switch (outcome.kind) {
        case 'insufficient-coins':
          state.feedback = { kind: 'insufficient-coins', message: outcome.message }
          state.phase = 'ready'
          return
        case 'rejected':
          state.feedback = { kind: 'error', message: outcome.message }
          state.phase = 'ready'
          return
        case 'ok':
          markTranscodePushed([state.target])
          state.serverStatus = 'pushing'
          state.submitted = true
          state.mode = 'vip_push'
          state.phase = 'done'
          return
        default: {
          const _exhaustive: never = outcome
          return _exhaustive
        }
      }
    }
    catch (cause) {
      if (isAbortError(cause, signal))
        return
      state.feedback = {
        kind: 'error',
        message: toErrorMessage(cause, '提交加速转码失败，请稍后重试'),
      }
      state.phase = 'ready'
    }
  }

  function dispose(): void {
    abortController.abort()
  }

  return {
    state,
    init,
    setMode,
    submit,
    dispose,
  }
}
