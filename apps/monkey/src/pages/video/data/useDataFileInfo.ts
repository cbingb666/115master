import type { Api } from '@115master/drive115'
import type { RecentIntent } from './recentIntent'
import { useAsyncState } from '@vueuse/core'
import { reactive } from 'vue'
import { drive115 } from '@/utils/drive115Instance'
import { historyPrivacy, privateResponse, shareResponse } from './historyPrivacy'

/** 文件信息 */
export function useDataFileInfo() {
  const fileInfo = useAsyncState(
    async (pickCode: string, recent?: RecentIntent) => {
      const response = await drive115.video.getFilesVideo({
        pickcode: pickCode,
        share_id: '0',
        local: '1',
      }, recent?.account.signal)
      if (recent) {
        const privacy = historyPrivacy(recent.account)
        if (privateResponse(response))
          privacy.revokeResponse({ pickCode, fid: recent.fid }, response, 'code')
        if (recent.account.signal.aborted || !response.state || shareResponse(response) || response.pick_code !== pickCode
          || (recent.fid !== undefined && response.file_id !== recent.fid)) {
          throw new Error('无法确认当前视频文件')
        }
        const identity = { pickCode, fid: response.file_id, eventId: recent.eventId }
        privacy.link(identity)
        if (privacy.hidden(identity))
          throw new Error('无法确认当前视频文件')
      }
      return response
    },
    {} as Api.VideoApi.Res.FilesVideo,
    {
      immediate: false,
      onError: () => {},
    },
  )

  return reactive(fileInfo)
}
