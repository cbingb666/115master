/** 获取视频文件信息请求 */
export interface GetFilesVideo {
  pickcode: string
  share_id: string
  local: string
}

export interface AccelerateTranscode {
  op: 'vip_push' | 'pay_push'
  pickcode: string
  sha1: string
}

export interface GetTranscodeCandidates {
  pick_code: string
}

export interface BatchAccelerateTranscode {
  file_ids: readonly string[]
}
