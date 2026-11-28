import type {
  SameDirCandidatesState,
  TranscodeApi,
  TranscodeFeedback,
  TranscodePaymentMode,
  TranscodeSingleTarget,
} from './model'
import { reactive } from 'vue'
import {
  classifySubmissionResponse,
  filterOtherDirectoryCandidates,
  getSameDirBatchIds,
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
  includeSameDir: boolean
  candidates: SameDirCandidatesState
  feedback: TranscodeFeedback | undefined
  submittedCount: number
  singlePushed: boolean
}

export interface SingleTranscodeController {
  readonly state: TranscodeSingleState
  init: () => Promise<void>
  setMode: (mode: TranscodePaymentMode) => void
  setIncludeSameDir: (include: boolean) => void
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
  let rawCandidates: { data: readonly string[] | null | undefined, totalCount: number } | undefined

  const state = reactive<TranscodeSingleState>({
    phase: 'ready',
    target: { ...target },
    mode: 'vip_push',
    serverStatus: resolveInitialStatus(target),
    checkingStatus: false,
    includeSameDir: true,
    candidates: { kind: 'idle' },
    feedback: undefined,
    submittedCount: 0,
    singlePushed: false,
  })

  function applyFilteredCandidates() {
    if (!rawCandidates)
      return
    const filtered = filterOtherDirectoryCandidates(
      rawCandidates.data,
      rawCandidates.totalCount,
      state.target.fileId,
    )
    state.candidates = {
      kind: 'ready',
      totalCount: filtered.totalCount,
      fileIds: filtered.fileIds,
    }
  }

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
          if (!state.target.fileId && info.file_id) {
            state.target.fileId = info.file_id
            applyFilteredCandidates()
          }
          if (!submitStarted && !state.singlePushed && state.phase !== 'done') {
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

    const tasks: Promise<void>[] = []

    state.candidates = { kind: 'loading' }
    tasks.push((async () => {
      try {
        const response = await api.getTranscodeCandidates({ pick_code: state.target.pickcode }, signal)
        if (signal.aborted)
          return
        if (!response.state) {
          state.candidates = {
            kind: 'error',
            message: response.message || response.msg || '获取同目录未转码视频失败',
          }
          return
        }
        rawCandidates = { data: response.data, totalCount: response.count ?? 0 }
        applyFilteredCandidates()
      }
      catch (cause) {
        if (isAbortError(cause, signal))
          return
        state.candidates = {
          kind: 'error',
          message: toErrorMessage(cause, '获取同目录未转码视频失败'),
        }
      }
    })())

    if (state.serverStatus === 'unknown' || !state.target.sha1)
      tasks.push(ensureStatusCheck().then(() => undefined))

    await Promise.all(tasks)
  }

  function setMode(mode: TranscodePaymentMode): void {
    if (state.phase !== 'ready' || state.serverStatus === 'pushing' || state.serverStatus === 'transcoded')
      return
    state.mode = mode
    state.feedback = undefined
  }

  function setIncludeSameDir(include: boolean): void {
    if (state.phase !== 'ready')
      return
    state.includeSameDir = include
  }

  async function submitSameDirBatch(batchIds: readonly string[], partialPrefix: boolean): Promise<boolean> {
    try {
      const response = await api.batchAccelerateTranscode({ file_ids: batchIds }, signal)
      if (signal.aborted)
        return false
      const outcome = classifySubmissionResponse(response)
      if (outcome.kind === 'ok') {
        markTranscodePushed(batchIds.map(fileId => ({ fileId })))
        state.submittedCount += batchIds.length
        return true
      }
      state.feedback = partialPrefix
        ? { kind: 'partial-batch-error', message: `当前视频已提交加速，但同目录其余视频批量提交失败：${outcome.message}` }
        : { kind: outcome.kind === 'insufficient-coins' ? 'insufficient-coins' : 'error', message: outcome.message }
      return false
    }
    catch (cause) {
      if (isAbortError(cause, signal))
        return false
      const message = toErrorMessage(cause, partialPrefix ? '请稍后重试' : '批量加速同目录视频失败，请稍后重试')
      state.feedback = partialPrefix
        ? { kind: 'partial-batch-error', message: `当前视频已提交加速，但同目录其余视频批量提交失败：${message}` }
        : { kind: 'error', message }
      return false
    }
  }

  async function submit(): Promise<void> {
    if (signal.aborted || state.phase !== 'ready' || state.serverStatus === 'transcoded')
      return

    if (!state.target.pickcode) {
      state.feedback = { kind: 'error', message: '缺少视频提取码，无法提交加速转码' }
      return
    }

    state.feedback = undefined
    const requestedMode = state.mode

    let currentStatus: TranscodeSingleServerStatus = state.serverStatus
    if (currentStatus === 'unknown' || statusCheckPromise || !state.target.sha1) {
      state.phase = 'submitting'
      currentStatus = await ensureStatusCheck()
      if (signal.aborted)
        return
      if (currentStatus === 'transcoded') {
        state.phase = 'ready'
        return
      }
      if (currentStatus === 'pushing' && requestedMode === 'pay_push') {
        state.phase = 'ready'
        return
      }
    }

    if (currentStatus === 'pushing') {
      const sameDirIds = getSameDirBatchIds(state.candidates, state.includeSameDir)
      if (sameDirIds.length === 0) {
        state.phase = 'ready'
        return
      }
      submitStarted = true
      state.phase = 'submitting'
      const ok = await submitSameDirBatch(sameDirIds, false)
      if (!signal.aborted)
        state.phase = ok ? 'done' : 'ready'
      return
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
          state.singlePushed = true
          state.submittedCount += 1
          break
        default: {
          const _exhaustive: never = outcome
          return _exhaustive
        }
      }

      if (state.mode === 'vip_push') {
        const sameDirIds = getSameDirBatchIds(state.candidates, state.includeSameDir)
        if (sameDirIds.length > 0)
          await submitSameDirBatch(sameDirIds, true)
      }

      if (!signal.aborted) {
        state.mode = 'vip_push'
        state.phase = 'done'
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
    setIncludeSameDir,
    submit,
    dispose,
  }
}
