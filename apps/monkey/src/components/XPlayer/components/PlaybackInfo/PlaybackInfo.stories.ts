import type { AvPlayerRuntimeInfo } from '../../hooks/playerCore/avPlayerRuntimeInfo'
import type { Mp4PlaybackDetails } from '../../hooks/playerCore/mp4PlaybackDetails'
import type { PlayerContext } from '../../hooks/usePlayerProvide'
import { Button } from '@115master/ui'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { provide, ref } from 'vue'
import preview from '../../../../../.storybook/preview'
import { PlayerCoreType } from '../../hooks/playerCore/types'
import { usePlaybackInfo } from '../../hooks/usePlaybackInfo'
import { PlayerSymbol } from '../../hooks/usePlayerProvide'
import PlaybackInfo from './index'

const sourceUrl = `https://media.example.test/${'long-path/'.repeat(16)}video.mkv`
const mp4Details: Mp4PlaybackDetails = {
  media: { videoCodec: 'avc1.640028', audioCodec: 'mp4a.40.2', width: 1920, height: 1080, duration: 7200, sampleRate: 48000, channels: 2, averageFramerate: 23.98, videoBitrate: 4200000, audioBitrate: 192000, keyframeInterval: 2 },
  streams: [
    { id: 1, mediaType: 'Video', codec: 'avc1.640028' },
    { id: 2, mediaType: 'Audio', codec: 'mp4a.40.2', language: 'zh', sampleRate: 48000, channels: 2 },
  ],
  playback: { currentTime: 120, bufferedSeconds: 24, bufferedRanges: [[0, 144]], totalFrames: 2878, droppedFrames: 0, estimatedFramerate: 23.9 },
  network: { bytes: 1048576, durationMs: 800, bytesPerSecond: 1310720 },
}

const meta = preview.type<{ args: { scenario: 'empty' | 'playing' | 'structuredMetadata' | 'error' | 'native' | 'shortAddress' | 'loading' | 'hls' | 'waiting' | 'buffering' | 'mp4' | 'mp4Partial' | 'mp4Buffers', runtimeInfo?: AvPlayerRuntimeInfo } }>().meta({
  title: 'UI/XPlayer/PlaybackInfo',
  component: PlaybackInfo,
  tags: ['autodocs', 'test'],
  args: { scenario: 'empty' },
  parameters: {
    controls: { disable: true },
    docs: { description: { component: '播放信息面板，可从播放器右键菜单的文件信息下方打开，也可使用 Shift+S。查看视频源、媒体流与内核运行数据，用于排查播放问题；播放参数直接显示，长地址按需展开，查看不会切换媒体流。' } },
  },
  render: args => ({
    components: { Button, PlaybackInfo },
    setup() {
      const playbackInfo = usePlaybackInfo()
      playbackInfo.visible.value = true
      const isMp4Source = args.scenario.startsWith('mp4') || args.scenario === 'structuredMetadata'
      const metadata: Record<string, unknown> = { title: '主画面' }
      if (args.scenario === 'structuredMetadata') {
        const circular: Record<string, unknown> = {}
        circular.self = circular
        Object.assign(metadata, {
          elst: [{ segmentDuration: 9007199254740993n, mediaTime: -1n, mediaRate: 1, mediaRateFraction: 0 }],
          unreadable: circular,
          encoder: '示例编码器',
        })
      }
      /** 仅提供面板读取的上下文，避免初始化播放器和访问真实媒体。 */
      const core = args.scenario === 'empty'
        ? undefined
        : {
            type: args.scenario.startsWith('mp4') ? PlayerCoreType.Mp4 : args.scenario === 'hls' ? PlayerCoreType.Hls : ['native', 'buffering'].includes(args.scenario) ? PlayerCoreType.Native : PlayerCoreType.AvPlayer,
            runtimeInfo: args.runtimeInfo,
            playbackDetails: args.scenario === 'mp4'
              ? mp4Details
              : args.scenario === 'mp4Partial'
                ? { media: { audioCodec: 'mp4a.40.2', duration: Number.NaN, averageFramerate: -1 }, streams: [], playback: { currentTime: 0, bufferedSeconds: 0, totalFrames: 0, droppedFrames: 0 }, network: {} } satisfies Mp4PlaybackDetails
                : args.scenario === 'mp4Buffers'
                  ? { ...mp4Details, playback: { ...mp4Details.playback, bufferedRanges: Array.from({ length: 30 }, (_, index) => [index * 120, index * 120 + 30] as [number, number]) } }
                  : undefined,
            loaded: !['loading', 'error'].includes(args.scenario),
            isLoading: ['loading', 'buffering'].includes(args.scenario),
            videoWidth: ['loading', 'error'].includes(args.scenario) ? 0 : 1920,
            videoHeight: ['loading', 'error'].includes(args.scenario) ? 0 : 1080,
            videoStreamId: 0,
            audioStreamId: 1,
            subtitleStreamId: null,
            streams: ['loading', 'error'].includes(args.scenario)
              ? []
              : [
                  { id: 0, mediaType: 'Video', metadata, codecparProxy: { codecId: 27 } },
                  { id: 1, mediaType: 'Audio', metadata: { language: 'zh' }, codecparProxy: { codecId: 86018, chLayout: { nbChannels: 2 } } },
                  { id: 2, mediaType: 'Audio', metadata: { title: '备用音轨', language: 'en' }, codecparProxy: { codecId: 86018 } },
                ],
            isSupportStream: () => true,
            stats: args.scenario.startsWith('mp4') || ['native', 'hls', 'waiting', 'loading', 'error', 'buffering'].includes(args.scenario)
              ? undefined
              : {
                  width: 1920,
                  height: 1080,
                  videocodec: 'H.264',
                  audiocodec: 'AAC',
                  videoRenderFramerate: 24,
                  audioCurrentTime: 1200,
                  videoCurrentTime: 1200,
                },
            loadError: args.scenario === 'error' ? new Error('无法解码视频帧：示例诊断信息') : undefined,
          }
      provide(PlayerSymbol, {
        playbackInfo,
        playerCore: ref(core),
        source: { current: ref(args.scenario === 'empty'
          ? null
          : {
              name: isMp4Source ? '示例视频.mp4' : '示例视频 · 长片名与多音轨测试.mkv',
              type: args.scenario === 'hls' ? 'hls' : 'auto',
              extension: isMp4Source ? 'mp4' : args.scenario === 'hls' ? 'm3u8' : 'mkv',
              url: args.scenario === 'structuredMetadata' ? 'https://media.example.test/video.mp4' : args.scenario === 'shortAddress' ? 'https://example.test/v.mp4' : sourceUrl,
            }) },
      } as unknown as PlayerContext)
      return { playbackInfo }
    },
    template: '<div><Button @click="playbackInfo.toggleVisible">打开播放信息</Button><PlaybackInfo /></div>',
  }),
})

export const Default = meta.story({ name: '未加载视频' })
export const Loading = meta.story({ name: '等待视频加载', args: { scenario: 'loading' } })
export const Playing = meta.story({ name: '多媒体流与长地址', args: { scenario: 'playing', runtimeInfo: { mode: 'custom', videoDecoder: { backend: 'webcodecs', hardwareAcceleration: 'prefer-hardware' }, audioDecoder: { backend: 'wasm', wasm: { variant: 'simd', variantSource: 'metadata', threadCount: 1 } }, videoRenderer: 'webgpu', workers: { videoDecoder: true, audioDecoder: true, videoRenderer: true } } } })
export const StructuredMetadata = meta.story({ name: '结构化媒体元数据', args: { scenario: 'structuredMetadata' } })
export const LoadError = meta.story({ name: '加载失败', args: { scenario: 'error' } })
export const ShortAddress = meta.story({ name: '单行视频地址', args: { scenario: 'shortAddress' } })
export const Hls = meta.story({ name: 'HLS 播放信息', args: { scenario: 'hls' } })
export const WaitingPlaybackInfo = meta.story({ name: '等待统计数据', args: { scenario: 'waiting' } })
export const Buffering = meta.story({ name: '播放中缓冲', args: { scenario: 'buffering' } })
export const Native = meta.story({ name: '原生内核', args: { scenario: 'native' } })
export const Mse = meta.story({ name: 'AVPlayer MSE', args: { scenario: 'playing', runtimeInfo: { mode: 'mse', videoDecoder: { backend: 'browser' }, audioDecoder: { backend: 'browser' }, videoRenderer: 'browser' } } })
export const SoftwareDecoding = meta.story({ name: 'AVPlayer 软解', args: { scenario: 'playing', runtimeInfo: { mode: 'custom', videoDecoder: { backend: 'wasm', wasm: { variant: 'simd', variantSource: 'metadata', threadCount: 4 } }, audioDecoder: { backend: 'webcodecs' }, videoRenderer: 'webgl', workers: { videoDecoder: true, audioDecoder: false, videoRenderer: true } } } })
export const SoftwarePreference = meta.story({ name: 'WebCodecs 软件优先', args: { scenario: 'playing', runtimeInfo: { mode: 'custom', videoDecoder: { backend: 'webcodecs', hardwareAcceleration: 'prefer-software' }, videoRenderer: 'canvas2d' } } })
export const UnknownDecoding = meta.story({ name: 'AVPlayer 解码方式未知', args: { scenario: 'playing', runtimeInfo: { mode: 'custom', videoDecoder: { backend: 'unknown' } } } })
export const RuntimePending = meta.story({ name: 'AVPlayer 启动中的内核信息', args: { scenario: 'waiting', runtimeInfo: { mode: 'unknown' } } })

StructuredMetadata.test('keeps playback information readable with structured metadata', async ({ canvasElement }) => {
  const page = within(document.body)
  const dialog = await page.findByRole('dialog', { name: '播放信息' })
  await waitFor(() => expect(dialog).toBeVisible())
  const streams = within(within(dialog).getByRole('region', { name: '媒体流' }))
  const editList = streams.getByText(/"segmentDuration": "9007199254740993"/)
  await expect(editList).toBeVisible()
  await expect(editList).toHaveTextContent('"mediaTime": "-1"')
  await expect(streams.getByText('主画面')).toBeVisible()
  await expect(streams.getByText('示例编码器')).toBeVisible()
  await expect(streams.getByText('无法显示此项')).toBeVisible()
  await expect(within(dialog).getByRole('region', { name: '内核信息' })).toBeVisible()

  await userEvent.click(within(dialog).getByRole('button', { name: '关闭' }))
  await waitFor(() => expect(page.queryByRole('dialog', { name: '播放信息' })).not.toBeInTheDocument())
  await userEvent.click(within(canvasElement).getByRole('button', { name: '打开播放信息' }))
  await waitFor(() => expect(page.getByRole('dialog', { name: '播放信息' })).toBeVisible())
})

RuntimePending.test('shows the raw runtime state while playback and statistics are not ready', async () => {
  const dialog = await within(document.body).findByRole('dialog', { name: '播放信息' })
  await waitFor(() => expect(dialog).toBeVisible())
  const kernel = within(within(dialog).getByRole('region', { name: '内核信息' }))
  await expect(kernel.getByText('mode', { exact: true })).toBeVisible()
  await expect(kernel.getByText('unknown', { exact: true })).toBeVisible()
  await expect(kernel.queryByText('videoDecoder.backend')).not.toBeInTheDocument()
  await expect(kernel.queryByText('videoRenderFramerate')).not.toBeInTheDocument()
})

Playing.test('shows the hardware-preferred path reported by AVPlayer', async () => {
  const dialog = await within(document.body).findByRole('dialog', { name: '播放信息' })
  await waitFor(() => expect(dialog).toBeVisible())
  const kernel = within(within(dialog).getByRole('region', { name: '内核信息' }))
  await expect(kernel.getByText('custom')).toBeVisible()
  const overview = within(within(dialog).getByRole('region', { name: '媒体概览' }))
  await expect(overview.queryByText('mode')).not.toBeInTheDocument()
  await expect(within(dialog).queryByRole('region', { name: '原始统计' })).not.toBeInTheDocument()
  await expect(kernel.getByText('prefer-hardware')).toBeVisible()
  await expect(kernel.getByText('webcodecs')).toBeVisible()
  await expect(kernel.getByText('webgpu')).toBeVisible()
})

Mse.test('leaves MSE hardware selection to the browser', async () => {
  const dialog = await within(document.body).findByRole('dialog', { name: '播放信息' })
  await waitFor(() => expect(dialog).toBeVisible())
  const kernel = within(within(dialog).getByRole('region', { name: '内核信息' }))
  await expect(kernel.getByText('mse', { exact: true })).toBeVisible()
  await expect(kernel.getAllByText('browser')).toHaveLength(3)
  await expect(kernel.queryByText('videoDecoder.wasm.threadCount')).not.toBeInTheDocument()
  await expect(kernel.queryByText('videoDecoder.hardwareAcceleration')).not.toBeInTheDocument()
  await expect(kernel.queryByText(/硬解|软解/)).not.toBeInTheDocument()
})

SoftwareDecoding.test('shows the software decoding path', async () => {
  const dialog = await within(document.body).findByRole('dialog', { name: '播放信息' })
  await waitFor(() => expect(dialog).toBeVisible())
  const kernel = within(within(dialog).getByRole('region', { name: '内核信息' }))
  await expect(kernel.getByText('wasm', { exact: true })).toBeVisible()
  await expect(kernel.getByText('simd', { exact: true })).toBeVisible()
  await expect(kernel.getByText('videoDecoder.wasm.threadCount')).toBeVisible()
  await expect(kernel.getByText('videoDecoder.wasm.variantSource')).toBeVisible()
  await expect(kernel.getByText('metadata', { exact: true })).toBeVisible()
  await expect(kernel.getByText('videoDecoder.wasm.threadCount').nextElementSibling).toHaveTextContent(/^4$/)
  await expect(kernel.getByText('false', { exact: true })).toBeVisible()
})

SoftwarePreference.test('distinguishes a WebCodecs preference from confirmed WASM software decoding', async () => {
  const dialog = await within(document.body).findByRole('dialog', { name: '播放信息' })
  await waitFor(() => expect(dialog).toBeVisible())
  const kernel = within(within(dialog).getByRole('region', { name: '内核信息' }))
  await expect(kernel.getByText('webcodecs')).toBeVisible()
  await expect(kernel.getByText('prefer-software')).toBeVisible()
  await expect(kernel.getByText('canvas2d')).toBeVisible()
  await expect(kernel.queryByText(/软解/)).not.toBeInTheDocument()
})

UnknownDecoding.test('does not guess decoding when diagnostics are unavailable', async () => {
  const dialog = await within(document.body).findByRole('dialog', { name: '播放信息' })
  await waitFor(() => expect(dialog).toBeVisible())
  const kernel = within(within(dialog).getByRole('region', { name: '内核信息' }))
  await expect(kernel.getByText('unknown', { exact: true })).toBeVisible()
  await expect(kernel.queryByText(/硬解|软解/)).not.toBeInTheDocument()
})

Default.test('closes from the sole icon button in the upper right', async ({ canvasElement }) => {
  const page = within(document.body)
  const dialog = await page.findByRole('dialog', { name: '播放信息' })
  const close = within(dialog).getByRole('button', { name: '关闭' })
  const heading = within(dialog).getByRole('heading', { name: '播放信息' })
  await expect(within(dialog).getAllByRole('button')).toHaveLength(1)
  await expect(close).toHaveTextContent(/^$/)
  await waitFor(() => {
    expect(close.getBoundingClientRect().top).toBeLessThan(heading.getBoundingClientRect().bottom)
    expect(close.getBoundingClientRect().right).toBeGreaterThan(heading.getBoundingClientRect().right - 20)
  })
  await userEvent.click(close)
  await waitFor(() => expect(page.queryByRole('dialog', { name: '播放信息' })).not.toBeInTheDocument())

  await userEvent.click(within(canvasElement).getByRole('button', { name: '打开播放信息' }))
  const reopened = await page.findByRole('dialog', { name: '播放信息' })
  within(reopened).getByRole('button', { name: '关闭' }).focus()
  await userEvent.keyboard('{Enter}')
  await waitFor(() => expect(page.queryByRole('dialog', { name: '播放信息' })).not.toBeInTheDocument())
})

Default.test('explains why playback information is unavailable', async () => {
  const dialog = await within(document.body).findByRole('dialog', { name: '播放信息' })
  await waitFor(() => expect(dialog).toBeVisible())
  const canvas = within(dialog)
  await expect(canvas.getByRole('status')).toHaveTextContent('还没有打开视频')
  await expect(canvas.getByText('打开视频后，可以在这里查看播放信息。')).toBeVisible()
  await expect(canvas.queryByRole('region', { name: '媒体概览' })).not.toBeInTheDocument()
  await expect(canvas.queryByText('未知')).not.toBeInTheDocument()
  await expect(canvas.queryByText('未初始化')).not.toBeInTheDocument()
})

Playing.test('shows all playback details directly and expands the address with the keyboard', async () => {
  const { userEvent: native } = await import('vitest/browser')
  const dialog = await within(document.body).findByRole('dialog', { name: '播放信息' })
  await waitFor(() => expect(dialog).toBeVisible())
  const canvas = within(dialog)
  await expect(canvas.getByText('1920 × 1080')).toBeVisible()
  await expect(within(canvas.getByRole('region', { name: '媒体概览' })).getByText('H.264', { exact: true })).toBeVisible()
  await expect(canvas.getByText('24 帧/秒')).toBeVisible()
  await expect(canvas.queryByRole('heading', { name: '更多信息' })).not.toBeInTheDocument()
  await expect(within(canvas.getByRole('region', { name: '媒体概览' })).getByText('AvPlayer')).toBeVisible()
  await expect(canvas.getByText('videoRenderFramerate')).toBeVisible()
  await expect(canvas.getAllByText('编解码器 ID')[0]).toBeVisible()
  await expect(canvas.queryByText('技术详情', { exact: true })).not.toBeInTheDocument()
  const video = canvas.getByRole('region', { name: '视频 · ID 0' })
  await expect(within(video).getByText('使用中')).toBeVisible()
  await expect(within(canvas.getByRole('region', { name: '音频 · ID 2' })).queryByText('使用中')).not.toBeInTheDocument()
  const address = canvas.getByText(sourceUrl)
  await expect(address).toBeVisible()
  const expand = await canvas.findByRole('button', { name: '展开视频源地址' })
  await expect(expand).toHaveAttribute('aria-expanded', 'false')
  const collapsedHeight = address.clientHeight
  await expect(address.scrollWidth).toBeGreaterThan(address.clientWidth)
  expand.focus()
  await native.keyboard('{Enter}')
  await waitFor(() => expect(expand).toHaveAttribute('aria-expanded', 'true'))
  await expect(address.clientHeight).toBeGreaterThan(collapsedHeight)
  await userEvent.click(canvas.getByRole('button', { name: '收起视频源地址' }))
  await waitFor(() => expect(address.clientHeight).toBe(collapsedHeight))
  await expect(canvas.getByText('videoRenderFramerate')).toBeVisible()
  await expect(canvas.getByText('音画时间差（A−V）')).toBeVisible()
})

LoadError.test('focuses on the failure and reveals diagnostic information on request', async () => {
  const dialog = await within(document.body).findByRole('dialog', { name: '播放信息' })
  await waitFor(() => expect(dialog).toBeVisible())
  const canvas = within(dialog)
  await expect(canvas.getByRole('alert')).toHaveTextContent('视频没能打开')
  await expect(canvas.queryByRole('region', { name: '媒体概览' })).not.toBeInTheDocument()
  await expect(canvas.queryByRole('region', { name: '媒体流' })).not.toBeInTheDocument()
  const message = canvas.getByText('Error: 无法解码视频帧：示例诊断信息')
  await expect(message).not.toBeVisible()
  await userEvent.click(canvas.getByText('错误详情'))
  await expect(message).toBeVisible()
  await expect(canvas.getByText('示例视频 · 长片名与多音轨测试.mkv')).toBeVisible()
})

Loading.test('shows the loading state without exposing incomplete playback information', async () => {
  const dialog = await within(document.body).findByRole('dialog', { name: '播放信息' })
  await waitFor(() => expect(dialog).toBeVisible())
  const canvas = within(dialog)
  await expect(canvas.getByRole('status')).toHaveTextContent('正在加载视频')
  await expect(canvas.getByRole('status')).toHaveAttribute('aria-busy', 'true')
  await expect(canvas.queryByRole('region', { name: '媒体概览' })).not.toBeInTheDocument()
  await expect(canvas.queryByRole('region', { name: '媒体流' })).not.toBeInTheDocument()
})

Native.test('shows available information directly without a missing-data warning', async () => {
  const dialog = await within(document.body).findByRole('dialog', { name: '播放信息' })
  await waitFor(() => expect(dialog).toBeVisible())
  const canvas = within(dialog)
  await expect(canvas.queryByRole('status')).not.toBeInTheDocument()
  const address = canvas.getByText(sourceUrl)
  await expect(address).toBeVisible()
  await expect(within(canvas.getByRole('region', { name: '媒体概览' })).getByText('Native')).toBeVisible()
  const expand = await canvas.findByRole('button', { name: '展开视频源地址' })
  await userEvent.click(expand)
  await expect(expand).toHaveAttribute('aria-expanded', 'true')
})

ShortAddress.test('shows a single-line address without an expansion control', async () => {
  const dialog = await within(document.body).findByRole('dialog', { name: '播放信息' })
  await waitFor(() => expect(dialog).toBeVisible())
  const canvas = within(dialog)
  await expect(canvas.getByText('https://example.test/v.mp4')).toBeVisible()
  await expect(canvas.queryByRole('button', { name: '展开视频源地址' })).not.toBeInTheDocument()
})

Hls.test('shows the address and available video information without an empty state', async () => {
  const dialog = await within(document.body).findByRole('dialog', { name: '播放信息' })
  await waitFor(() => expect(dialog).toBeVisible())
  const canvas = within(dialog)
  await expect(canvas.queryByRole('status')).not.toBeInTheDocument()
  await expect(canvas.queryByRole('alert')).not.toBeInTheDocument()
  await expect(canvas.getByText(sourceUrl)).toBeVisible()
  await expect(canvas.getByText('1920 × 1080')).toBeVisible()
})

WaitingPlaybackInfo.test('keeps available information visible before statistics arrive', async () => {
  const dialog = await within(document.body).findByRole('dialog', { name: '播放信息' })
  await waitFor(() => expect(dialog).toBeVisible())
  const canvas = within(dialog)
  await expect(canvas.getByRole('region', { name: '媒体概览' })).toBeVisible()
  await expect(canvas.getByText(sourceUrl)).toBeVisible()
  await expect(canvas.getByText('1920 × 1080')).toBeVisible()
  await expect(canvas.queryByRole('status')).not.toBeInTheDocument()
  await expect(canvas.getByRole('region', { name: '视频 · ID 0' })).toBeVisible()
})

Buffering.test('keeps loaded video information visible while buffering', async () => {
  const dialog = await within(document.body).findByRole('dialog', { name: '播放信息' })
  await waitFor(() => expect(dialog).toBeVisible())
  const canvas = within(dialog)
  await expect(canvas.getByText(sourceUrl)).toBeVisible()
  await expect(canvas.getByText('1920 × 1080')).toBeVisible()
  await expect(canvas.queryByText('正在加载视频')).not.toBeInTheDocument()
})

export const Mp4 = meta.story({ name: 'MP4 完整信息', args: { scenario: 'mp4' } })
export const Mp4Partial = meta.story({ name: 'MP4 部分信息与零计数', args: { scenario: 'mp4Partial' } })
export const Mp4Buffers = meta.story({ name: 'MP4 多段缓冲', args: { scenario: 'mp4Buffers' } })

Mp4.test('shows MP4 media, active tracks and latest completed request with explicit units', async () => {
  const dialog = await within(document.body).findByRole('dialog', { name: '播放信息' })
  await waitFor(() => expect(dialog).toBeVisible())
  const canvas = within(dialog)
  await expect(canvas.getByText('23.98 帧/秒')).toBeVisible()
  await expect(canvas.getByText('4200 kbps')).toBeVisible()
  await expect(canvas.getByRole('region', { name: '音频 · ID 2' })).toBeInTheDocument()
  await expect(canvas.getAllByRole('region').map(region => region.getAttribute('aria-label')))
    .toEqual(['播放信息面板', '媒体概览', '媒体流', '视频 · ID 1', '音频 · ID 2', '内核信息'])
  const overview = within(canvas.getByRole('region', { name: '媒体概览' }))
  await expect(overview.getAllByRole('term').map(term => term.textContent?.trim()))
    .toEqual(['视频源', '文件格式', '分辨率', '视频编码', '音频编码', '播放帧率（估算）', '播放内核', '类型', '视频源地址'])
  const statistics = within(canvas.getByRole('region', { name: '内核信息' }))
  await expect(statistics.getAllByRole('term').map(term => term.textContent?.trim()).slice(0, 12))
    .toEqual(['音频编码', '视频编码', '宽度', '高度', '声道数', '音频采样率', '最近请求平均速度（估算）', '平均音频码率', '平均视频码率', '平均帧率', '播放帧率（估算）', '平均关键帧间隔'])
  const request = within(canvas.getByRole('region', { name: '内核信息' }))
  await expect(request.getByText('1024 KiB')).toBeInTheDocument()
  await expect(request.getByText('800 毫秒')).toBeInTheDocument()
  await expect(request.getByText('最近请求平均速度（估算）')).toBeInTheDocument()
})

Mp4Partial.test('preserves zero counters and hides missing or invalid information', async () => {
  const dialog = await within(document.body).findByRole('dialog', { name: '播放信息' })
  await waitFor(() => expect(dialog).toBeVisible())
  const canvas = within(dialog)
  const playback = within(canvas.getByRole('region', { name: '内核信息' }))
  await expect(playback.getAllByText('0 帧')).toHaveLength(2)
  await expect(playback.getAllByText('0 秒')).toHaveLength(2)
  await expect(canvas.queryByText('平均帧率')).not.toBeInTheDocument()
  await expect(canvas.queryByText('时长', { exact: true })).not.toBeInTheDocument()
  await expect(canvas.queryByRole('region', { name: '媒体流' })).not.toBeInTheDocument()
  await expect(canvas.queryByText('最近请求耗时')).not.toBeInTheDocument()
  await expect(canvas.queryByText(/NaN|Infinity/)).not.toBeInTheDocument()
})

Mp4Buffers.test('keeps all buffered ranges readable in the narrow panel', async () => {
  const { page } = await import('vitest/browser')
  const viewport = { width: window.innerWidth, height: window.innerHeight }
  try {
    await page.viewport(360, 800)
    const dialog = await within(document.body).findByRole('dialog', { name: '播放信息' })
    await waitFor(() => expect(dialog).toBeVisible())
    const canvas = within(dialog)
    const ranges = canvas.getByText(/0–30 秒；120–150 秒/)
    await expect(ranges).toHaveTextContent('3480–3510 秒')
    await waitFor(() => expect(ranges.scrollWidth).toBeLessThanOrEqual(ranges.clientWidth + 1))
  }
  finally {
    await page.viewport(viewport.width, viewport.height)
  }
})
