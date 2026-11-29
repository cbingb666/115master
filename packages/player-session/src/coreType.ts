/**
 * 播放器核心类型
 */
export enum PlayerCoreType {
  // 原生
  Native = 'Native',
  // AvPlayer
  AvPlayer = 'AvPlayer',
  // hls.js
  Hls = 'HLS.js',
  // xgplayer-mp4
  Mp4 = 'xgplayer-mp4',
}

/** 原文件首选核心；HLS 播放方式由源和浏览器能力决定。 */
export type PreferredPlayerCore = 'auto' | PlayerCoreType.Native | PlayerCoreType.Mp4 | PlayerCoreType.AvPlayer
