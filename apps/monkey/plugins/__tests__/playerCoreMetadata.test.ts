import { describe, expect, it } from 'vitest'
import { resolvePlayerCoreMetadata } from '../playerCoreMetadata'

const avPlayerSource = 'AVPlayer version v1.3.1-26-g38b4bc3 Copyright'

describe('播放内核构建元数据', () => {
  it('解析依赖发布提交和 AvPlayer 产物内嵌提交', () => {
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
        version: '1.3.1-26',
        commit: '38b4bc3',
        commitUrl: undefined,
      },
    ])
  })

  it('解析 AvPlayer 正式标签对应的提交', () => {
    const metadata = resolvePlayerCoreMetadata('1.6.15', '3.0.27', 'AVPlayer version v1.3.1 Copyright')
    expect(metadata[2]?.commit).toBe('152f629d3021fd8013efa464fcb7b55f9fbe7753')
    expect(metadata[2]?.commitUrl).toBe('https://github.com/zhaohappy/libmedia/commit/152f629d3021fd8013efa464fcb7b55f9fbe7753')
  })

  it.each([
    ['1.6.16', '3.0.27', avPlayerSource, 'HLS.js 1.6.16'],
    ['1.6.15', '3.0.28', avPlayerSource, 'xgplayer-mp4 3.0.28'],
    ['1.6.15', '3.0.27', 'AVPlayer version v1.3.2 Copyright', 'AvPlayer 1.3.2'],
    ['1.6.15', '3.0.27', '', 'AvPlayer'],
  ])('拒绝未经确认的版本映射或缺少版本标记的产物', (hls, mp4, source, expected) => {
    expect(() => resolvePlayerCoreMetadata(hls, mp4, source)).toThrow(expected)
  })
})
