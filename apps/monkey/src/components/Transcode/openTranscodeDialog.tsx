import type { Share } from '@115master/drive115'
import type { AppModalService } from '@/app/modal'
import type { TranscodeApi, TranscodeSingleTarget } from '@/transcode'
import { createBatchTranscodeController, createSingleTranscodeController } from '@/transcode'
import { BatchTranscodeActions, BatchTranscodeContent } from './BatchTranscodeDialog'
import { SingleTranscodeActions, SingleTranscodeContent } from './SingleTranscodeDialog'

export type TranscodeDialogInput
  = | { kind: 'single', target: TranscodeSingleTarget }
    | { kind: 'batch', items: readonly Share.Entity.FilesItem[] }

export interface OpenTranscodeDialogOptions {
  input: TranscodeDialogInput
  api: TranscodeApi
  modal: Pick<AppModalService, 'open'>
}

export interface TranscodeDialogResult {
  submitted: boolean
  count: number
  singlePushed: boolean
}

export async function openTranscodeDialog(
  options: OpenTranscodeDialogOptions,
): Promise<TranscodeDialogResult> {
  if (options.input.kind === 'single') {
    const controller = createSingleTranscodeController(options.input.target, options.api)
    const isBusy = () => controller.state.phase === 'submitting'

    const handle = options.modal.open({
      title: '加速视频转码',
      size: 'md',
      history: true,
      confirmOnEnter: false,
      showConfirm: false,
      showCancel: false,
      get closeOnEscape() { return !isBusy() },
      get closeOnBackdrop() { return !isBusy() },
      get closeOnSwipe() { return !isBusy() },
      onCancel: controller.dispose,
      content: () => (
        <SingleTranscodeContent
          state={controller.state}
          onUpdate:mode={controller.setMode}
          onUpdate:includeSameDir={controller.setIncludeSameDir}
        />
      ),
      actions: () => (
        <SingleTranscodeActions
          state={controller.state}
          onClose={() => {
            controller.dispose()
            handle.close()
          }}
          onSubmit={() => void controller.submit()}
        />
      ),
    })

    void controller.init()

    try {
      await handle.closed
      return {
        submitted: controller.state.submittedCount > 0,
        count: controller.state.submittedCount,
        singlePushed: controller.state.singlePushed,
      }
    }
    finally {
      controller.dispose()
    }
  }

  const controller = createBatchTranscodeController(options.input.items, options.api)
  const isBusy = () => controller.state.phase === 'running'

  const handle = options.modal.open({
    title: '批量 VIP 加速转码',
    size: 'md',
    history: true,
    confirmOnEnter: false,
    showConfirm: false,
    showCancel: false,
    get closeOnEscape() { return !isBusy() },
    get closeOnBackdrop() { return !isBusy() },
    get closeOnSwipe() { return !isBusy() },
    onCancel: controller.dispose,
    content: () => <BatchTranscodeContent state={controller.state} />,
    actions: () => (
      <BatchTranscodeActions
        state={controller.state}
        onClose={() => {
          controller.dispose()
          handle.close()
        }}
        onSubmit={() => void controller.submit()}
        onRetry={() => void controller.retryFailed()}
      />
    ),
  })

  try {
    await handle.closed
    return {
      submitted: controller.state.submittedCount > 0,
      count: controller.state.submittedCount,
      singlePushed: false,
    }
  }
  finally {
    controller.dispose()
  }
}
