// @vitest-environment jsdom

import type { AvPlayerRuntimeInfo } from '@/components/XPlayer/hooks/playerCore/avPlayerRuntimeInfo'
import type { Mp4PlaybackDetails } from '@/components/XPlayer/hooks/playerCore/mp4PlaybackDetails'
import { ModalHost } from '@115master/ui'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, ref, shallowRef } from 'vue'
import { PlayerCoreType } from '@/components/XPlayer/hooks/playerCore/types'

interface MockPlayerCore {
  type?: PlayerCoreType
  loaded?: boolean
  canplay?: boolean
  isLoading?: boolean
  videoWidth?: number
  videoHeight?: number
  playbackDetails?: Mp4PlaybackDetails
  runtimeInfo?: AvPlayerRuntimeInfo
  stats?: Record<string, unknown>
  streams?: Array<Record<string, unknown>>
}

const mockPlayerCore = shallowRef<MockPlayerCore | undefined>()
const mockSourceCurrent = shallowRef<{
  name?: string
  extension?: string
  type?: string
  url?: string
} | undefined>()
const mockFatalError = shallowRef<unknown>()
const mockVisible = ref(false)

vi.mock('@/components/XPlayer/hooks/usePlayerProvide', () => ({
  usePlayerContext: () => ({
    playerCore: mockPlayerCore,
    source: {
      current: mockSourceCurrent,
      fatalError: mockFatalError,
    },
    playbackInfo: {
      visible: mockVisible,
    },
  }),
}))

const { default: PlaybackInfo } = await import('../PlaybackInfo')

const HAN_OR_CJK_PUNCTUATION = /[\u3000-\u303F\u3400-\u9FFF\uF900-\uFAFF\uFF00-\uFFEF]/

const apps: ReturnType<typeof createApp>[] = []

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    unobserve() {}
    disconnect() {}
  })
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query.includes('min-width') || query.includes('prefers-reduced-motion'),
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }))
  HTMLDialogElement.prototype.showModal ??= function () {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close ??= function () {
    this.removeAttribute('open')
  }
})

afterEach(() => {
  apps.splice(0).forEach(app => app.unmount())
  document.body.replaceChildren()
  mockPlayerCore.value = undefined
  mockSourceCurrent.value = undefined
  mockFatalError.value = undefined
  mockVisible.value = false
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

async function mountPlaybackInfo() {
  const host = document.createElement('div')
  document.body.append(host)
  const app = createApp({
    setup: () => () => h(ModalHost, null, {
      default: () => h(PlaybackInfo),
    }),
  })
  app.mount(host)
  apps.push(app)
  await nextTick()
  return host
}

function readDefinitionList(section: Element | null) {
  if (!section)
    return []
  return [...section.querySelectorAll('dl > div')].map(row => [
    row.querySelector('dt')?.textContent ?? '',
    row.querySelector('dd')?.textContent ?? '',
  ] as const)
}

function readKernelGroups(section: Element | null) {
  if (!section)
    return []
  return [...section.querySelectorAll(':scope > div > section')].map(group => ({
    ariaLabel: group.getAttribute('aria-label') ?? '',
    title: group.querySelector('h4')?.textContent ?? '',
    entries: readDefinitionList(group),
  }))
}

it('xgplayer-mp4 完整 playbackDetails 在内核信息中按媒体、播放、网络分组并保留原始键名与数值，媒体概览与媒体流保持不变', async () => {
  mockVisible.value = true
  mockSourceCurrent.value = {
    name: 'sample.mp4',
    extension: 'mp4',
    type: 'auto',
    url: 'https://example.invalid/sample.mp4',
  }
  mockPlayerCore.value = {
    type: PlayerCoreType.Mp4,
    loaded: true,
    playbackDetails: {
      media: {
        audioCodec: 'mp4a.40.2',
        videoCodec: 'avc1.640028',
        width: 1920,
        height: 1080,
        channels: 2,
        sampleRate: 48000,
        audioBitrate: 128000,
        videoBitrate: 4200000,
        averageFramerate: 23.976,
        keyframeInterval: 4.1708,
        duration: 3600.5,
      },
      streams: [
        { id: 1, mediaType: 'Video', codec: 'avc1.640028' },
        { id: 2, mediaType: 'Audio', codec: 'mp4a.40.2', channels: 2, sampleRate: 48000, language: 'eng' },
      ],
      playback: {
        currentTime: 12.345,
        bufferedSeconds: 131.655,
        bufferedRanges: [[0, 144], [200.5, 260.25]],
        totalFrames: 300,
        droppedFrames: 2,
        estimatedFramerate: 23.981,
      },
      network: {
        bytes: 1048576,
        durationMs: 250.5,
        bytesPerSecond: 4185932.135,
      },
    },
  }

  await mountPlaybackInfo()

  const kernelSection = document.querySelector('section[aria-label="内核信息"]')
  expect(kernelSection).not.toBeNull()

  const groups = readKernelGroups(kernelSection)
  expect(groups).toEqual([
    {
      ariaLabel: '媒体',
      title: '媒体',
      entries: [
        ['audioCodec', 'mp4a.40.2'],
        ['videoCodec', 'avc1.640028'],
        ['width', '1920'],
        ['height', '1080'],
        ['channels', '2'],
        ['sampleRate', '48000'],
        ['audioBitrate', '128000'],
        ['videoBitrate', '4200000'],
        ['averageFramerate', '23.976'],
        ['keyframeInterval', '4.1708'],
        ['duration', '3600.5'],
      ],
    },
    {
      ariaLabel: '播放',
      title: '播放',
      entries: [
        ['currentTime', '12.345'],
        ['bufferedSeconds', '131.655'],
        ['bufferedRanges', '[0, 144], [200.5, 260.25]'],
        ['totalFrames', '300'],
        ['droppedFrames', '2'],
        ['estimatedFramerate', '23.981'],
      ],
    },
    {
      ariaLabel: '网络',
      title: '网络',
      entries: [
        ['bytes', '1048576'],
        ['durationMs', '250.5'],
        ['bytesPerSecond', '4185932.135'],
      ],
    },
  ])

  const kernelEntries = readDefinitionList(kernelSection)
  expect(kernelEntries).toHaveLength(20)
  for (const [key, value] of kernelEntries) {
    expect(key).not.toMatch(HAN_OR_CJK_PUNCTUATION)
    expect(value).not.toMatch(HAN_OR_CJK_PUNCTUATION)
  }

  const overviewSection = document.querySelector('section[aria-label="媒体概览"]')
  expect(overviewSection).not.toBeNull()
  const overviewMap = Object.fromEntries(readDefinitionList(overviewSection))
  expect(overviewMap['视频源']).toBe('sample.mp4')
  expect(overviewMap['文件格式']).toBe('mp4')
  expect(overviewMap['分辨率']).toBe('1920 × 1080')
  expect(overviewMap['视频编码']).toBe('avc1.640028')
  expect(overviewMap['音频编码']).toBe('mp4a.40.2')
  expect(overviewMap['播放帧率（估算）']).toBe('23.98 帧/秒')
  expect(overviewMap['播放内核']).toBe(PlayerCoreType.Mp4)
  expect(overviewMap['类型']).toBe('自动识别')

  const streamsSection = document.querySelector('section[aria-label="媒体流"]')
  expect(streamsSection).not.toBeNull()
  const audioStream = streamsSection?.querySelector('section[aria-label="音频 · ID 2"]') ?? null
  expect(readDefinitionList(audioStream)).toEqual([
    ['编码', 'mp4a.40.2'],
    ['声道数', '2 声道'],
    ['采样率', '48000 Hz'],
    ['语言', 'eng'],
  ])
})

it('xgplayer-mp4 局部或非法 playbackDetails 保留有效 0 值、忽略无效字段并省略空分组', async () => {
  mockVisible.value = true
  mockSourceCurrent.value = {
    name: 'edge.mp4',
    extension: 'mp4',
  }
  mockPlayerCore.value = {
    type: PlayerCoreType.Mp4,
    loaded: true,
    playbackDetails: {
      media: {
        audioCodec: '   ',
        videoCodec: '',
        width: 0,
        height: -1080,
        channels: Number.NaN,
        sampleRate: Number.POSITIVE_INFINITY,
        audioBitrate: -1,
        videoBitrate: 0,
        averageFramerate: Number.NEGATIVE_INFINITY,
        keyframeInterval: 0,
        duration: -10,
      },
      streams: [],
      playback: {
        currentTime: 0,
        bufferedSeconds: 0,
        bufferedRanges: [
          [-1, 5],
          [10, 10],
          [12, 8],
          [0, 0],
          [Number.NaN, 5],
          [0, Number.POSITIVE_INFINITY],
        ],
        totalFrames: 0,
        droppedFrames: 0,
        estimatedFramerate: Number.NaN,
      },
      network: {
        bytes: -1,
        durationMs: 0,
        bytesPerSecond: Number.NaN,
      },
    },
  }

  await mountPlaybackInfo()

  const kernelSection = document.querySelector('section[aria-label="内核信息"]')
  expect(kernelSection).not.toBeNull()
  expect(readKernelGroups(kernelSection)).toEqual([
    {
      ariaLabel: '媒体',
      title: '媒体',
      entries: [
        ['videoBitrate', '0'],
      ],
    },
    {
      ariaLabel: '播放',
      title: '播放',
      entries: [
        ['currentTime', '0'],
        ['bufferedSeconds', '0'],
        ['totalFrames', '0'],
        ['droppedFrames', '0'],
      ],
    },
  ])
  expect(kernelSection?.querySelector('section[aria-label="网络"]')).toBeNull()
})

it('avPlayer 内核信息按运行环境、视频、音频、网络与同步、其他分组，保留原始字段与 undefined/null', async () => {
  mockVisible.value = true
  mockSourceCurrent.value = {
    name: 'movie.mkv',
    extension: 'mkv',
  }
  mockPlayerCore.value = {
    type: PlayerCoreType.AvPlayer,
    loaded: true,
    runtimeInfo: {
      mode: 'custom',
      videoDecoder: {
        backend: 'wasm',
        wasm: {
          variant: 'simd',
          variantSource: 'metadata',
          threadCount: 4,
        },
      },
      audioDecoder: { backend: 'webcodecs' },
      videoRenderer: 'webgpu',
      workers: {
        videoDecoder: true,
        audioDecoder: false,
      },
    },
    stats: {
      jitter: 1.5,
      audiocodec: 'aac',
      videoDropFrames: 0,
      width: 3840,
      videocodec: 'hevc',
      channels: 2,
      bandwidth: 1200000,
      optionalField: undefined,
      videoRenderFramerate: 59.94,
      sampleRate: 48000,
      emptyField: null,
      audioCurrentTime: 10.5,
      videoCurrentTime: 10.25,
    },
  }

  await mountPlaybackInfo()

  const kernelSection = document.querySelector('section[aria-label="内核信息"]')
  expect(kernelSection).not.toBeNull()

  expect(readKernelGroups(kernelSection)).toEqual([
    {
      ariaLabel: '运行环境',
      title: '运行环境',
      entries: [
        ['mode', 'custom'],
        ['videoDecoder.backend', 'wasm'],
        ['videoDecoder.wasm.variant', 'simd'],
        ['videoDecoder.wasm.variantSource', 'metadata'],
        ['videoDecoder.wasm.threadCount', '4'],
        ['audioDecoder.backend', 'webcodecs'],
        ['videoRenderer', 'webgpu'],
        ['workers.videoDecoder', 'true'],
        ['workers.audioDecoder', 'false'],
      ],
    },
    {
      ariaLabel: '视频',
      title: '视频',
      entries: [
        ['videocodec', 'hevc'],
        ['width', '3840'],
        ['videoRenderFramerate', '59.94'],
      ],
    },
    {
      ariaLabel: '音频',
      title: '音频',
      entries: [
        ['audiocodec', 'aac'],
        ['channels', '2'],
        ['sampleRate', '48000'],
      ],
    },
    {
      ariaLabel: '网络与同步',
      title: '网络与同步',
      entries: [
        ['bandwidth', '1200000'],
        ['jitter', '1.5'],
        ['A-V', '0.25'],
      ],
    },
    {
      ariaLabel: '其他',
      title: '其他',
      entries: [
        ['videoDropFrames', '0'],
        ['optionalField', 'undefined'],
        ['emptyField', 'null'],
      ],
    },
  ])

  const kernelEntries = readDefinitionList(kernelSection)
  expect(kernelSection?.textContent).not.toContain('音画时间差')
  expect(kernelSection?.textContent).not.toContain('未知')
  for (const [key, value] of kernelEntries) {
    expect(key).not.toMatch(HAN_OR_CJK_PUNCTUATION)
    expect(value).not.toMatch(HAN_OR_CJK_PUNCTUATION)
  }
})

it('avPlayer 的 stats 仅包含 audioCurrentTime 与 videoCurrentTime 时仅渲染网络与同步分组与 A-V', async () => {
  mockVisible.value = true
  mockSourceCurrent.value = {
    name: 'av-only.mkv',
    extension: 'mkv',
  }
  mockPlayerCore.value = {
    type: PlayerCoreType.AvPlayer,
    stats: {
      audioCurrentTime: 4,
      videoCurrentTime: 4.5,
    },
  }

  await mountPlaybackInfo()

  const kernelSection = document.querySelector('section[aria-label="内核信息"]')
  expect(kernelSection).not.toBeNull()
  expect(readKernelGroups(kernelSection)).toEqual([
    {
      ariaLabel: '网络与同步',
      title: '网络与同步',
      entries: [
        ['A-V', '-0.5'],
      ],
    },
  ])
  const dt = kernelSection?.querySelector('dt')
  expect(dt?.classList.contains('font-mono')).toBe(true)
  expect(dt?.classList.contains('text-xs')).toBe(true)
})

it('视频加载中时显示加载指示并标明忙碌状态，就绪后展示媒体概览', async () => {
  mockVisible.value = true
  mockSourceCurrent.value = { name: 'loading.mp4', extension: 'mp4' }
  mockPlayerCore.value = { type: PlayerCoreType.Mp4, isLoading: true }

  await mountPlaybackInfo()

  const status = document.querySelector('[role="status"]')
  expect(status?.textContent).toContain('正在加载视频…')
  expect(status?.hasAttribute('aria-busy')).toBe(false)
  expect(status?.closest('[aria-busy="true"]')).not.toBeNull()
  expect(document.querySelector('section[aria-label="媒体概览"]')).toBeNull()

  mockPlayerCore.value = { type: PlayerCoreType.Mp4, isLoading: false, loaded: true }
  await nextTick()

  expect(document.querySelector('[aria-busy="true"]')).toBeNull()
  expect(document.querySelector('section[aria-label="媒体概览"]')).not.toBeNull()
})
