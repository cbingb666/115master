import type { Mp4PlaybackDetails } from '../../hooks/playerCore/mp4PlaybackDetails'
import { Button, Dialog, DialogHeader, scrollbar } from '@115master/ui'
import { computed, defineComponent, toDisplayString } from 'vue'
import { getAvPlayerRuntimeItems } from '@/components/XPlayer/hooks/playerCore/avPlayerRuntimeInfo'
import { PlayerCoreType } from '@/components/XPlayer/hooks/playerCore/types'
import { usePlayerContext } from '@/components/XPlayer/hooks/usePlayerProvide'
import { I, Icon } from '@/icons'
import PlaybackOverview from './PlaybackOverview'

/** MP4 编辑列表等元数据包含嵌套 BigInt；单项无法格式化时仍保留面板其余内容。 */
function formatMetadataValue(value: unknown): string {
  try {
    if (value !== null && typeof value === 'object') {
      return JSON.stringify(value, (_key, item: unknown) => typeof item === 'bigint' ? String(item) : item, 2) ?? ''
    }
    return toDisplayString(value)
  }
  catch {
    return '无法显示此项'
  }
}

export default defineComponent({
  name: 'PlaybackInfo',
  setup() {
    /** 读取播放器上下文 */
    const { playerCore, source, playbackInfo } = usePlayerContext()

    // 基础类型定义
    interface StreamInfo {
      [key: string]: unknown
      id: number
      mediaType: string
    }

    /** ==================== Player Core 信息 ==================== */
    const playerCoreType = computed(() => {
      if (!playerCore.value)
        return '未初始化'
      /** 使用类型保护机制处理类型问题 */
      const core = playerCore.value as unknown as { type?: PlayerCoreType }
      return core.type ?? '未知'
    })

    const playbackDetails = computed(() => (playerCore.value as unknown as {
      playbackDetails?: Mp4PlaybackDetails
    } | undefined)?.playbackDetails)

    function nonnegativeNumber(value: unknown) {
      return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined
    }

    function numberText(value: number) {
      return String(Number(value.toFixed(2)))
    }

    function addNumber(items: Record<string, string>, label: string, value: unknown, unit: string, allowZero = false) {
      const number = allowZero ? nonnegativeNumber(value) : positiveNumber(value)
      if (number !== undefined)
        items[label] = `${numberText(number)} ${unit}`
    }

    /** MP4 与 AvPlayer 保持编码、尺寸、音频、码率、帧率、关键帧的统计顺序。 */
    const mp4StatsItems = computed(() => {
      const items: Record<string, string> = {}
      const details = playbackDetails.value
      if (!details)
        return items
      const { media, playback, network } = details
      if (media.audioCodec?.trim())
        items['音频编码'] = media.audioCodec
      if (media.videoCodec?.trim())
        items['视频编码'] = media.videoCodec
      addNumber(items, '宽度', media.width, '像素')
      addNumber(items, '高度', media.height, '像素')
      addNumber(items, '声道数', media.channels, '声道')
      addNumber(items, '音频采样率', media.sampleRate, 'Hz')
      addNumber(items, '最近请求平均速度（估算）', network.bytesPerSecond === undefined ? undefined : network.bytesPerSecond / 1024, 'KiB/秒', true)
      addNumber(items, '平均音频码率', media.audioBitrate === undefined ? undefined : media.audioBitrate / 1000, 'kbps')
      addNumber(items, '平均视频码率', media.videoBitrate === undefined ? undefined : media.videoBitrate / 1000, 'kbps')
      addNumber(items, '平均帧率', media.averageFramerate, '帧/秒')
      addNumber(items, '播放帧率（估算）', playback.estimatedFramerate, '帧/秒', true)
      addNumber(items, '平均关键帧间隔', media.keyframeInterval, '秒')
      /** AvPlayer 没有对应项的诊断字段接在既有统计顺序之后。 */
      addNumber(items, '时长', media.duration, '秒')
      addNumber(items, '播放位置', playback.currentTime, '秒', true)
      addNumber(items, '当前位置可播放缓冲', playback.bufferedSeconds, '秒', true)
      const ranges = playback.bufferedRanges?.filter(([start, end]) => nonnegativeNumber(start) !== undefined && positiveNumber(end) !== undefined && end > start)
      if (ranges?.length)
        items['已缓冲区间'] = ranges.map(([start, end]) => `${numberText(start)}–${numberText(end)} 秒`).join('；')
      addNumber(items, '总视频帧数', playback.totalFrames, '帧', true)
      addNumber(items, '丢帧数', playback.droppedFrames, '帧', true)
      addNumber(items, '最近请求下载量', network.bytes === undefined ? undefined : network.bytes / 1024, 'KiB', true)
      addNumber(items, '最近请求耗时', network.durationMs, '毫秒')
      return items
    })

    /** 播放信息项目 */
    const statsItems = computed(() => {
      if (!playerCore.value)
        return {}

      const core = playerCore.value as unknown as {
        stats?: Record<string, unknown>
      }
      if (!core.stats)
        return {}

      const result: Record<string, unknown> = {}
      for (const key in core.stats) {
        if (key !== 'audioCurrentTime' && key !== 'videoCurrentTime') {
          result[key] = core.stats[key]
        }
      }

      return result
    })

    const kernelInfoItems = computed(() => {
      const core = playerCore.value
      const runtime = core?.type === PlayerCoreType.AvPlayer && core.runtimeInfo
        ? getAvPlayerRuntimeItems(core.runtimeInfo)
        : {}
      return { ...runtime, ...(playbackDetails.value ? mp4StatsItems.value : statsItems.value) }
    })

    /** ==================== Source 信息 ==================== */
    const overviewItems = computed(() => {
      const items: Record<string, string> = {}
      const current = source.current.value
      const core = playerCore.value
      const stats = statsItems.value
      const media = playbackDetails.value?.media
      if (current?.name)
        items['视频源'] = current.name
      if (current?.extension)
        items['文件格式'] = current.extension

      const width = positiveNumber(media?.width) ?? positiveNumber(core?.videoWidth) ?? positiveNumber(stats.width)
      const height = positiveNumber(media?.height) ?? positiveNumber(core?.videoHeight) ?? positiveNumber(stats.height)
      if (width && height)
        items['分辨率'] = `${width} × ${height}`
      if (typeof stats.videocodec === 'string' && stats.videocodec)
        items['视频编码'] = stats.videocodec
      if (typeof stats.audiocodec === 'string' && stats.audiocodec)
        items['音频编码'] = stats.audiocodec
      if (media?.videoCodec?.trim())
        items['视频编码'] = media.videoCodec
      if (media?.audioCodec?.trim())
        items['音频编码'] = media.audioCodec
      const framerate = stats.videoRenderFramerate
      if (typeof framerate === 'number' && Number.isFinite(framerate) && framerate >= 0)
        items['播放帧率'] = `${Number(framerate.toFixed(2))} 帧/秒`
      if (playbackDetails.value)
        addNumber(items, '播放帧率（估算）', playbackDetails.value.playback.estimatedFramerate, '帧/秒', true)
      items['播放内核'] = playerCoreType.value
      items['类型'] = current?.type === 'hls' ? 'HLS' : '自动识别'
      return items
    })

    function positiveNumber(value: unknown) {
      return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined
    }

    function streamTypeName(type: string) {
      const names: Record<string, string> = { Video: '视频', Audio: '音频', Subtitle: '字幕' }
      return names[type] ?? type
    }

    // ==================== Streams 信息 ====================
    /** 获取所有流 */
    const streams = computed((): Array<StreamInfo> => {
      if (!playerCore.value)
        return []
      if (playbackDetails.value)
        return playbackDetails.value.streams.map(stream => ({ ...stream }))
      const core = playerCore.value as unknown as { type?: PlayerCoreType, streams?: Array<StreamInfo> }
      return core.type === PlayerCoreType.AvPlayer ? core.streams ?? [] : []
    })

    /** 是否有流 */
    const hasStreams = computed(() => streams.value.length > 0)

    /** 判断是否是活动流 */
    function isActiveStream(id: number): boolean {
      if (playbackDetails.value)
        return true
      if (!playerCore.value)
        return false

      const core = playerCore.value as unknown as {
        audioStreamId?: number
        videoStreamId?: number
        subtitleStreamId?: number
      }

      const streamIds = [
        core.audioStreamId,
        core.videoStreamId,
        core.subtitleStreamId,
      ]

      return streamIds.includes(id)
    }

    /** 获取流的所有属性（用于渲染） */
    function getStreamProperties(stream: StreamInfo) {
      const properties: Record<string, unknown> = {}

      if (playbackDetails.value) {
        if (typeof stream.codec === 'string' && stream.codec.trim())
          properties['编码'] = stream.codec
        const audio: Record<string, string> = {}
        addNumber(audio, '声道数', stream.channels, '声道')
        addNumber(audio, '采样率', stream.sampleRate, 'Hz')
        if (typeof stream.language === 'string' && stream.language.trim())
          audio['语言'] = stream.language
        return { ...properties, ...audio }
      }

      // 支持情况
      if (playerCore.value) {
        const core = playerCore.value as unknown as {
          isSupportStream?: (stream: StreamInfo) => boolean
        }

        if (typeof core.isSupportStream === 'function') {
          properties['支持播放'] = core.isSupportStream(stream) ? '是' : '否'
        }
      }

      // 编解码器ID
      if (stream.codecparProxy) {
        const codecPar = stream.codecparProxy as Record<string, unknown>
        if (codecPar.codecId != null) {
          properties['编解码器 ID'] = codecPar.codecId
        }

        // 音频通道数（仅音频流）
        if (stream.mediaType === 'Audio' && codecPar.chLayout) {
          const chLayout = codecPar.chLayout as Record<string, unknown>
          if (chLayout.nbChannels) {
            properties['声道数'] = chLayout.nbChannels
          }
        }
      }

      // 元数据
      if (stream.metadata) {
        const metadata = stream.metadata as Record<string, unknown>
        Object.entries(metadata).forEach(([key, value]) => {
          const labels: Record<string, string> = { title: '标题', language: '语言' }
          properties[labels[key] ?? key] = formatMetadataValue(value)
        })
      }

      return properties
    }

    // ==================== 内核信息 ====================
    /** 是否有内核运行信息或统计数据 */
    const hasKernelInfo = computed(() => Object.keys(kernelInfoItems.value).length > 0)

    /** 是否有音频和视频时间 */
    const hasAudioVideoTimes = computed(() => {
      if (!playerCore.value)
        return false

      const core = playerCore.value as unknown as {
        stats?: Record<string, unknown>
      }
      if (!core.stats)
        return false

      return 'audioCurrentTime' in core.stats && 'videoCurrentTime' in core.stats
    })

    /** 音频和视频时间差 */
    const audioVideoTimeDiff = computed(() => {
      if (!hasAudioVideoTimes.value || !playerCore.value)
        return 0

      const core = playerCore.value as unknown as {
        stats: {
          audioCurrentTime: number
          videoCurrentTime: number
        }
      }

      return (
        Number(core.stats.audioCurrentTime) - Number(core.stats.videoCurrentTime)
      )
    })

    // ==================== 错误信息 ====================
    /** 是否有加载错误 */
    const hasLoadError = computed(() => {
      if (!playerCore.value)
        return false
      const core = playerCore.value as unknown as { loadError?: unknown }
      return !!core.loadError
    })

    /** 格式化错误信息 */
    const errorMessage = computed(() => {
      if (!playerCore.value)
        return ''

      const core = playerCore.value as unknown as { loadError?: unknown }
      const error = core.loadError

      if (error instanceof Error) {
        return `${error.name}: ${error.message}`
      }
      return String(error || '')
    })
    /** 只在没有可用媒体信息时使用整页状态，局部缺失不遮挡已有内容。 */
    const hasMediaInfo = computed(() => {
      const core = playerCore.value
      return Object.values(playbackDetails.value?.media ?? {}).some(value => positiveNumber(value) !== undefined || (typeof value === 'string' && value.trim().length > 0))
        || hasStreams.value || hasKernelInfo.value || !!(core?.loaded || core?.canplay)
        || !!(positiveNumber(core?.videoWidth) && positiveNumber(core?.videoHeight))
    })

    const feedbackState = computed(() => {
      if (hasLoadError.value && !hasMediaInfo.value) {
        return {
          kind: 'error',
          title: '视频没能打开',
          description: '关闭面板后可尝试切换视频源。',
        }
      }
      if (!source.current.value) {
        return {
          kind: 'empty',
          title: '还没有打开视频',
          description: '打开视频后，可以在这里查看播放信息。',
        }
      }
      const core = playerCore.value
      if (!hasMediaInfo.value && (!core || core.isLoading)) {
        return {
          kind: 'loading',
          title: '正在加载视频',
          description: '加载完成后，播放信息会显示在这里。',
        }
      }
      return undefined
    })

    function renderFeedback(feedback: NonNullable<typeof feedbackState.value>) {
      return (
        <div
          key="feedback"
          class={['min-h-0 flex-1 overflow-y-auto px-5 py-6', scrollbar()]}
        >
          <div class="flex min-h-full flex-col items-center justify-center gap-5">
            <div
              role={feedback.kind === 'error' ? 'alert' : 'status'}
              aria-busy={feedback.kind === 'loading' ? true : undefined}
              class="flex flex-col items-center text-center"
            >
              <svg
                aria-hidden="true"
                viewBox="0 0 160 120"
                fill="none"
                class="text-base-content/50 mb-5 h-30 w-40"
              >
                <rect
                  x="30"
                  y="16"
                  width="108"
                  height="72"
                  rx="10"
                  class="fill-base-content/5 stroke-base-content/15"
                  stroke-width="2"
                />
                <rect
                  x="18"
                  y="28"
                  width="108"
                  height="72"
                  rx="10"
                  class="fill-(--ui-surface-bg)"
                  stroke="currentColor"
                  stroke-width="2"
                />
                <path d="M18 80h108M40 90h30M52 110h40M72 100v10" stroke="currentColor" stroke-width="2" stroke-linecap="round" />
                <circle cx="72" cy="54" r="18" class="fill-base-content/5" />
                {feedback.kind === 'empty'
                  ? (
                      <path d="m68 46 12 8-12 8V46Z" fill="currentColor" stroke="currentColor" stroke-linejoin="round" />
                    )
                  : feedback.kind === 'loading'
                    ? (
                        <g
                          key={1}
                          stroke="currentColor"
                          stroke-width="2"
                          stroke-linecap="round"
                        >
                          <circle cx="72" cy="54" r="10" />
                          <path d="M72 48v6l4 3" />
                        </g>
                      )
                    : (
                        <g key={2} stroke="currentColor" stroke-width="2.5" stroke-linecap="round">
                          <path d="M72 44v12M72 63v.5" />
                        </g>
                      )}
              </svg>
              <h3 class="text-base-content m-0 text-base font-semibold">{feedback.title}</h3>
              <p class="text-base-content/70 mt-2 mb-0 max-w-xs text-sm leading-relaxed">{feedback.description}</p>
            </div>
            {feedback.kind === 'error'
              ? (
                  <details class="w-full max-w-md text-sm">
                    <summary class="text-base-content/80 hover:text-base-content focus-visible:outline-primary mx-auto w-fit cursor-pointer rounded py-2 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2">错误详情</summary>
                    <div class="mt-3 space-y-2 [overflow-wrap:anywhere]">
                      {source.current.value?.name
                        ? (
                            <p class="m-0">{source.current.value.name}</p>
                          )
                        : null}
                      <pre class="m-0 font-mono text-xs whitespace-pre-wrap">{errorMessage.value}</pre>
                    </div>
                  </details>
                )
              : null}
          </div>
        </div>
      )
    }

    function renderContent() {
      const feedback = feedbackState.value
      if (feedback)
        return renderFeedback(feedback)

      return (
        <div
          key="details"
          class={['min-h-0 flex-1 space-y-6 overflow-y-auto px-5 pt-3 pb-5 text-sm select-text', scrollbar()]}
        >
          {hasLoadError.value
            ? (
                <section
                  role="alert"
                  aria-label="播放错误"
                  class="border-error/40 border-l-2 pl-4"
                >
                  <h3 class="m-0 font-medium">播放遇到问题</h3>
                  <p class="text-base-content/70 mt-1 mb-2">关闭面板后可尝试切换视频源。</p>
                  <details>
                    <summary class="text-base-content/80 hover:text-base-content focus-visible:outline-primary cursor-pointer rounded py-2 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2">错误详情</summary>
                    <pre class="mt-2 font-mono text-xs [overflow-wrap:anywhere] whitespace-pre-wrap">{errorMessage.value}</pre>
                  </details>
                </section>
              )
            : null}
          <section aria-label="媒体概览">
            <h3 class="text-base-content m-0 mb-3 text-sm font-semibold">媒体概览</h3>
            <PlaybackOverview items={overviewItems.value} url={source.current.value?.url} />
          </section>
          {hasStreams.value
            ? (
                <section aria-label="媒体流">
                  <h3 class="text-base-content m-0 mb-3 text-sm font-semibold">
                    {'媒体流 '}
                    <span class="text-base-content/70 ml-1 text-xs font-normal">{streams.value.length}</span>
                  </h3>
                  <div class="divide-base-content/10 divide-y">
                    {streams.value.map(stream => (
                      <section
                        key={stream.id}
                        aria-label={`${streamTypeName(stream.mediaType)} · ID ${stream.id}`}
                        class="py-3 first:pt-0 last:pb-0"
                      >
                        <div class="mb-2 grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] items-baseline gap-x-4 gap-y-1 sm:grid-cols-[10rem_minmax(0,1fr)]">
                          <h4 class="m-0 font-medium">{streamTypeName(stream.mediaType)}</h4>
                          <div class="flex min-w-0 flex-wrap items-center gap-2">
                            <span class="text-base-content/70 font-mono text-xs">
                              {'ID '}
                              {stream.id}
                            </span>
                            {isActiveStream(stream.id)
                              ? (
                                  <span class="bg-base-content/10 text-base-content rounded px-2 py-0.5 text-xs font-medium">使用中</span>
                                )
                              : null}
                          </div>
                        </div>
                        <dl class="m-0 space-y-1.5">
                          {Object.entries(getStreamProperties(stream)).map(([label, value]) => (
                            <div key={label} class="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] items-baseline gap-x-4 gap-y-1 sm:grid-cols-[10rem_minmax(0,1fr)]">
                              <dt class="text-base-content/70 min-w-0 [overflow-wrap:anywhere]">{label}</dt>
                              <dd class="text-base-content m-0 min-w-0 [overflow-wrap:anywhere]">{toDisplayString(value)}</dd>
                            </div>
                          ))}
                        </dl>
                      </section>
                    ))}
                  </div>
                </section>
              )
            : null}
          {hasKernelInfo.value
            ? (
                <section aria-label="内核信息">
                  <h3 class="text-base-content m-0 mb-3 text-sm font-semibold">内核信息</h3>
                  <dl class="mt-3 mb-0 space-y-2">
                    {Object.entries(kernelInfoItems.value).map(([key, value]) => (
                      <div
                        key={key}
                        class="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] items-baseline gap-x-4 gap-y-1 sm:grid-cols-[10rem_minmax(0,1fr)]"
                      >
                        <dt class="text-base-content/70 min-w-0 font-mono text-xs [overflow-wrap:anywhere]">{key}</dt>
                        <dd class="text-base-content m-0 min-w-0 font-mono [overflow-wrap:anywhere] tabular-nums">{toDisplayString(value ?? '未知')}</dd>
                      </div>
                    ))}
                    {hasAudioVideoTimes.value
                      ? (
                          <div class="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] items-baseline gap-x-4 gap-y-1 sm:grid-cols-[10rem_minmax(0,1fr)]">
                            <dt class="text-base-content/70 min-w-0 [overflow-wrap:anywhere]">音画时间差（A−V）</dt>
                            <dd class="text-base-content m-0 min-w-0 font-mono [overflow-wrap:anywhere] tabular-nums">{audioVideoTimeDiff.value}</dd>
                          </div>
                        )
                      : null}
                  </dl>
                </section>
              )
            : null}
        </div>
      )
    }

    return () => (
      <Dialog
        open={playbackInfo.visible.value}
        onUpdate:open={value => playbackInfo.visible.value = value}
        size="lg"
        label="播放信息"
        inset={false}
        v-slots={{
          default: () => (
            <section
              aria-label="播放信息面板"
              class="flex h-[min(42rem,80dvh)] min-h-0 flex-col"
            >
              <DialogHeader class="bg-(--ui-surface-bg)">
                <div class="flex items-center justify-between gap-4 px-5 py-3">
                  <h2 class="m-0 text-lg font-semibold">播放信息</h2>
                  <Button
                    variant="ghost"
                    shape="circle"
                    size="sm"
                    aria-label="关闭"
                    title="关闭"
                    onClick={() => playbackInfo.visible.value = false}
                  >
                    <Icon name={I.CLOSE} aria-hidden="true" />
                  </Button>
                </div>
              </DialogHeader>
              {renderContent()}
            </section>
          ),
        }}
      />
    )
  },
})
