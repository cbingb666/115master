import { describe, expect, it } from 'vitest'
import { resolvePlayerCoreMetadata } from '../playerCoreMetadata'

const avPlayerSource = 'AVPlayer version v1.3.1-61-g4360e09 Copyright'

describe('播放内核构建元数据', () => {
  it('解析依赖发布提交和 AvPlayer 发布包对应的构建提交', () => {
    expect(resolvePlayerCoreMetadata('1.6.15', '3.0.27', avPlayerSource)).toEqual([
      {
        name: 'HLS.js',
        version: '1.6.15',
        commit: 'ac191061e6bfdec8def1f0e97ebdb5fe657c2dbf',
        commitUrl: 'https://github.com/video-dev/hls.js/commit/ac191061e6bfdec8def1f0e97ebdb5fe657c2dbf',
      },
      {
        name: 'xgplayer-mp4',
        version: '3.0.27',
        commit: '2eaac0106d2e9201b33b25ca88b69aac0387f122',
        commitUrl: 'https://github.com/bytedance/xgplayer/commit/2eaac0106d2e9201b33b25ca88b69aac0387f122',
        patched: true,
        upstream: true,
      },
      {
        name: 'AvPlayer',
        version: '1.3.3',
        commit: '4360e097c921db02c51a25e8dea3a6f1472e64d8',
        commitUrl: 'https://github.com/cbingb666/libmedia/commit/4360e097c921db02c51a25e8dea3a6f1472e64d8',
      },
    ])
  })

  it.each([
    ['1.6.16', '3.0.27', avPlayerSource, 'HLS.js 1.6.16'],
    ['1.6.15', '3.0.28', avPlayerSource, 'xgplayer-mp4 3.0.28'],
    ['1.6.15', '3.0.27', 'AVPlayer version v1.3.2 Copyright', 'AvPlayer 1.3.2'],
    ['1.6.15', '3.0.27', 'AVPlayer version v1.3.1 Copyright', 'AvPlayer 1.3.1'],
    ['1.6.15', '3.0.27', 'AVPlayer version v1.3.1-62-g1234567 Copyright', 'AvPlayer 1.3.1-62-g1234567'],
    ['1.6.15', '3.0.27', '', 'AvPlayer'],
  ])('拒绝未经确认的版本映射或缺少版本标记的产物', (hls, mp4, source, expected) => {
    expect(() => resolvePlayerCoreMetadata(hls, mp4, source)).toThrow(expected)
  })
})
