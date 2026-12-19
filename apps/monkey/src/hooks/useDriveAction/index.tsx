import { useCloudDownloadAction } from './useCloudDownloadAction'
import { useDeleteAction } from './useDeleteAction'
import { useDownloadAction } from './useDownloadAction'
import { useExtractAction } from './useExtractAction'
import { useFileAction } from './useFileAction'
import { useFileFeedbackAction } from './useFileFeedbackAction'
import { useFileInfoAction } from './useFileInfoAction'
import { useMoveAction } from './useMoveAction'
import { useShortcutAction } from './useShortcutAction'
import { useTagAction } from './useTagAction'
import { useTranscodeAction } from './useTranscodeAction'

/** 操作 */
export function useDriveAction() {
  const { topBatch, starBatch, rateFiles, renameItem, newFolder } = useFileAction()
  const { reviewMove, moveBatch, dragMove, improve } = useMoveAction()
  const { deleteBatch } = useDeleteAction()
  const { cloudDownload } = useCloudDownloadAction()
  const { downloadBatch } = useDownloadAction()
  const { tagBatch, addTag } = useTagAction()
  const { setShortcut } = useShortcutAction()
  const { extract } = useExtractAction()
  const { accelerateItem, accelerateVideo } = useTranscodeAction()
  const { showItemInfo } = useFileInfoAction()
  const { showFeedback } = useFileFeedbackAction()

  return {
    topBatch,
    starBatch,
    rateFiles,
    reviewMove,
    moveBatch,
    dragMove,
    improve,
    deleteBatch,
    renameItem,
    newFolder,
    cloudDownload,
    downloadBatch,
    tagBatch,
    addTag,
    setShortcut,
    extract,
    accelerateItem,
    accelerateVideo,
    showItemInfo,
    showFeedback,
  }
}
