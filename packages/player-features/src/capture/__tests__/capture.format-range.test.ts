import type { VideoSource } from '@115master/player-session'
import { describe, expect, it } from 'vitest'
import {
  buildClipFilename,
  buildGifFilename,
  buildScreenshotFilename,
  formatByteSize,
  formatFilenameTimestamp,
  formatTimeShort,
  formatTimeWithTenths,
  sanitizeFilenameStem,
} from '../format.js'
import {
  clampClipRangeEnd,
  clampClipRangeStart,
  computeDefaultClipRange,
  resolveVideoClipCapabilities,
  setClipEndFromPlayhead,
  setClipStartFromPlayhead,
  validateClipRange,
} from '../range.js'

describe('capture filename & timestamp formatting', () => {
  it('sanitizes video names and removes extensions and unsafe path characters', () => {
    expect(sanitizeFilenameStem('星际轨道 [4K]/Ep:01*?.mp4')).toBe('星际轨道 [4K]_Ep_01')
    expect(sanitizeFilenameStem('   ...   ')).toBe('video')
    expect(sanitizeFilenameStem(undefined)).toBe('video')
    expect(sanitizeFilenameStem('demo.mkv')).toBe('demo')
    expect(sanitizeFilenameStem('a'.repeat(120)).length).toBeLessThanOrEqual(80)
  })

  it('formats timestamps and disambiguates rapid same-second screenshots with milliseconds', () => {
    expect(formatFilenameTimestamp(74)).toBe('00-01-14')
    expect(formatFilenameTimestamp(3725, 350)).toBe('01-02-05-350')
    expect(formatTimeWithTenths(74.24)).toBe('01:14.2')
    expect(formatTimeWithTenths(3725.8)).toBe('1:02:05.8')
    expect(formatTimeShort(74.9)).toBe('01:14')
    expect(formatByteSize(1536)).toBe('1.5 KB')
    expect(formatByteSize(2_202_009)).toBe('2.1 MB')

    const first = buildScreenshotFilename('星际轨道.mp4', 74, undefined, 10_200)
    expect(first.filename).toBe('星际轨道_00-01-14.png')

    const second = buildScreenshotFilename('星际轨道.mp4', 74, first.tracker, 10_550)
    expect(second.filename).toBe('星际轨道_00-01-14-550.png')

    expect(buildGifFilename('星际轨道.mp4', 12)).toBe('星际轨道_00-00-12.gif')
    expect(buildClipFilename('星际轨道.mp4', 74, 86.5, 'mp4')).toBe('星际轨道_00-01-14-00-01-26.mp4')
  })
})

describe('a-b clip range math & capability resolution', () => {
  it('computes valid default 10s ranges including near-end and very short videos', () => {
    expect(computeDefaultClipRange(20, 120)).toEqual({ start: 20, end: 30 })
    // 距片尾不足 5 秒时向前取 10 秒。
    expect(computeDefaultClipRange(118, 120)).toEqual({ start: 108, end: 118 })
    // 短于 10 秒的视频夹紧至总时长。
    expect(computeDefaultClipRange(1, 8)).toEqual({ start: 1, end: 8 })
    expect(computeDefaultClipRange(0.2, 3)).toEqual({ start: 0, end: 3 })
    expect(computeDefaultClipRange(5, 0)).toEqual({ start: 0, end: 0 })
  })

  it('prevents A and B handles from crossing with 1-second minimum gap protection', () => {
    expect(clampClipRangeStart({ start: 10, end: 20 }, 25, 100)).toEqual({ start: 19, end: 20 })
    expect(clampClipRangeEnd({ start: 10, end: 20 }, 5, 100)).toEqual({ start: 10, end: 11 })

    expect(setClipStartFromPlayhead({ start: 10, end: 20 }, 35, 100)).toEqual({ start: 35, end: 45 })
    expect(setClipEndFromPlayhead({ start: 30, end: 40 }, 15, 100)).toEqual({ start: 5, end: 15 })
  })

  it('validates clip durations for GIF and video modes', () => {
    expect(validateClipRange({ start: 0, end: 0.2 }, 'video').valid).toBe(false)
    expect(validateClipRange({ start: 0, end: 15 }, 'gif')).toEqual({ valid: true, severity: 'ok' })
    expect(validateClipRange({ start: 0, end: 15.5 }, 'gif').valid).toBe(false)

    expect(validateClipRange({ start: 0, end: 120 }, 'video')).toEqual({ valid: true, severity: 'ok' })
    expect(validateClipRange({ start: 0, end: 240 }, 'video')).toMatchObject({ valid: true, severity: 'warning' })
    expect(validateClipRange({ start: 0, end: 601 }, 'video')).toMatchObject({ valid: false, severity: 'error' })
  })

  it('resolves HLS, MP4 Range, and MKV cloud-transcode fallback capabilities', () => {
    const hls1080: VideoSource = { name: '1080P', url: '/1080.m3u8', type: 'hls', extension: 'm3u8', quality: 1080, displayQuality: '1080P' }
    const hls360: VideoSource = { name: '360P', url: '/360.m3u8', type: 'hls', extension: 'm3u8', quality: 360, displayQuality: '360P' }
    const origMp4: VideoSource = { name: 'Ultra', url: '/orig.mp4', type: 'auto', extension: 'mp4', quality: 0, displayQuality: 'Ultra' }
    const origMkv: VideoSource = { name: 'Ultra', url: '/orig.mkv', type: 'auto', extension: 'mkv', quality: 0, displayQuality: 'Ultra' }

    const mp4Cap = resolveVideoClipCapabilities(origMp4, [origMp4, hls360, hls1080])
    expect(mp4Cap.active.kind).toBe('mp4-range')
    expect(mp4Cap.options.map(o => o.source.url)).toEqual(['/orig.mp4', '/1080.m3u8', '/360.m3u8'])

    const mkvWithHls = resolveVideoClipCapabilities(origMkv, [origMkv, hls360, hls1080])
    expect(mkvWithHls.active).toMatchObject({ kind: 'hls', source: hls1080, fallbackFromOriginal: true })

    const mkvWithoutHls = resolveVideoClipCapabilities(origMkv, [origMkv])
    expect(mkvWithoutHls.active.kind).toBe('unsupported')
  })
})
