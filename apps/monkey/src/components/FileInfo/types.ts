import type { Api } from '@115master/drive115'

/** 打开时捕获的最小目标，不跟随列表选择或播放器切集变化。 */
export interface FileInfoTarget {
  id: string
  n: string
  fc: 0 | 1
  ico?: string
}

export interface FileInfoState {
  loading: boolean
  data?: Api.FileApi.Res.FileInfoData
  error?: string
}
