import type { Share } from '@115master/drive115'
import type { TranscodeApi, TranscodeBatchChunkState, TranscodeBatchPlan } from './model'
import { computed, reactive } from 'vue'
import { classifySubmissionResponse, isAbortError, planTranscodeBatch, toErrorMessage } from './model'
import { isTranscodePushed, markTranscodePushed } from './registry'

export interface TranscodeBatchState {
  phase: 'ready' | 'running' | 'done' | 'partial-error'
  plan: TranscodeBatchPlan
  chunkStates: TranscodeBatchChunkState[]
  readonly completedItems: number
  readonly failedItems: number
  readonly submittedCount: number
}

export interface BatchTranscodeController {
  readonly state: TranscodeBatchState
  submit: () => Promise<void>
  retryFailed: () => Promise<void>
  dispose: () => void
}

export function createBatchTranscodeController(
  items: readonly Share.Entity.FilesItem[],
  api: TranscodeApi,
): BatchTranscodeController {
  const abortController = new AbortController()
  const { signal } = abortController
  const plan = planTranscodeBatch(items, isTranscodePushed)
  const chunkStates = reactive<TranscodeBatchChunkState[]>(
    plan.chunks.map(() => ({ kind: 'pending' as const })),
  )

  const completedItems = computed(() =>
    chunkStates.reduce(
      (total, chunkState, index) => chunkState.kind === 'succeeded' ? total + (plan.chunks[index]?.length ?? 0) : total,
      0,
    ),
  )
  const failedItems = computed(() =>
    chunkStates.reduce(
      (total, chunkState, index) => chunkState.kind === 'failed' ? total + (plan.chunks[index]?.length ?? 0) : total,
      0,
    ),
  )

  const state: TranscodeBatchState = reactive({
    phase: 'ready' as TranscodeBatchState['phase'],
    plan,
    chunkStates,
    completedItems,
    failedItems,
    submittedCount: completedItems,
  })

  async function run(): Promise<void> {
    if (signal.aborted || state.phase === 'running' || plan.eligible.length === 0)
      return

    const hasRemaining = chunkStates.some(
      chunkState => chunkState.kind === 'pending' || chunkState.kind === 'failed',
    )
    if (!hasRemaining) {
      state.phase = 'done'
      return
    }

    state.phase = 'running'

    for (let index = 0; index < plan.chunks.length; index += 1) {
      const current = chunkStates[index]
      if (!current || current.kind === 'succeeded')
        continue
      if (signal.aborted)
        return

      const chunk = plan.chunks[index]!
      chunkStates[index] = { kind: 'running' }

      try {
        const response = await api.batchAccelerateTranscode({
          file_ids: chunk.map(item => item.fileId),
        }, signal)
        if (signal.aborted)
          return
        const outcome = classifySubmissionResponse(response)
        if (outcome.kind === 'ok') {
          chunkStates[index] = { kind: 'succeeded' }
          markTranscodePushed(chunk.map(item => ({ fileId: item.fileId, pickcode: item.pickcode })))
        }
        else {
          chunkStates[index] = { kind: 'failed', message: outcome.message }
          state.phase = 'partial-error'
          return
        }
      }
      catch (cause) {
        if (isAbortError(cause, signal))
          return
        chunkStates[index] = {
          kind: 'failed',
          message: toErrorMessage(cause, '批次提交失败，请稍后重试'),
        }
        state.phase = 'partial-error'
        return
      }
    }

    if (!signal.aborted)
      state.phase = 'done'
  }

  function dispose(): void {
    abortController.abort()
  }

  return {
    state,
    submit: run,
    retryFailed: run,
    dispose,
  }
}
