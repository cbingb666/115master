import type { Api } from '@115master/drive115'

/** 打开时捕获的最小目标，不跟随列表选择或播放器切集变化。 */
export interface FileInfoTarget {
  id: string
  n: string
  fc: 0 | 1
  ico?: string
  iv?: number
  pc?: string
  u?: string
}

export interface FileInfoState {
  loading: boolean
  data?: Api.FileApi.Res.FileInfoData
  error?: string
  image?: {
    loading: boolean
    data?: { width?: number, height?: number }
    error?: string
  }
  video?: {
    loading: boolean
    data?: Pick<Api.VideoApi.Res.FilesVideo, 'play_long' | 'width' | 'height'>
    error?: string
  }
}
