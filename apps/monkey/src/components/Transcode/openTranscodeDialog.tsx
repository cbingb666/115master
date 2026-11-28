import type { AppModalService } from '@/app/modal'
import type { TranscodeApi, TranscodeSingleTarget } from '@/transcode'
import { createSingleTranscodeController } from '@/transcode'
import { SingleTranscodeActions, SingleTranscodeContent } from './SingleTranscodeDialog'

export interface OpenTranscodeDialogOptions {
  target: TranscodeSingleTarget
  api: TranscodeApi
  modal: Pick<AppModalService, 'open'>
}

export interface TranscodeDialogResult {
  submitted: boolean
}

export async function openTranscodeDialog(
  options: OpenTranscodeDialogOptions,
): Promise<TranscodeDialogResult> {
  const controller = createSingleTranscodeController(options.target, options.api)
  function isBusy(): boolean {
    return controller.state.phase === 'submitting'
  }

  const handle = options.modal.open({
    title: '加速转码',
    size: 'sm',
    history: true,
    confirmOnEnter: false,
    showConfirm: false,
    showCancel: false,
    initialFocus: '[data-transcode-dialog-root]',
    get closeOnEscape() { return !isBusy() },
    get closeOnBackdrop() { return !isBusy() },
    get closeOnSwipe() { return !isBusy() },
    onCancel: controller.dispose,
    content: () => (
      <SingleTranscodeContent
        state={controller.state}
        onUpdate:mode={controller.setMode}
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
      submitted: controller.state.submitted,
    }
  }
  finally {
    controller.dispose()
  }
}
