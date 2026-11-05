<template>
  <Dialog v-model:open="playbackInfo.visible.value" size="lg" label="播放信息" :inset="false">
    <section aria-label="播放信息面板" class="flex h-[min(42rem,80dvh)] min-h-0 flex-col">
      <DialogHeader class="bg-(--ui-surface-bg)">
        <div class="flex items-center justify-between gap-4 px-5 py-3">
          <h2 class="m-0 text-lg font-semibold">
            播放信息
          </h2>
          <Button
            variant="ghost"
            shape="circle"
            size="sm"
            aria-label="关闭"
            title="关闭"
            @click="playbackInfo.visible.value = false"
          >
            <Icon :name="I.CLOSE" aria-hidden="true" />
          </Button>
        </div>
      </DialogHeader>

      <div v-if="feedbackState" :class="scrollbar()" class="min-h-0 flex-1 overflow-y-auto px-5 py-6">
        <div class="flex min-h-full flex-col items-center justify-center gap-5">
          <div
            :role="feedbackState.kind === 'error' ? 'alert' : 'status'"
            :aria-busy="feedbackState.kind === 'loading' ? true : undefined"
            class="flex flex-col items-center text-center"
          >
            <svg aria-hidden="true" viewBox="0 0 160 120" fill="none" class="text-base-content/50 mb-5 h-30 w-40">
              <rect x="30" y="16" width="108" height="72" rx="10" class="fill-base-content/5 stroke-base-content/15" stroke-width="2" />
              <rect x="18" y="28" width="108" height="72" rx="10" class="fill-(--ui-surface-bg)" stroke="currentColor" stroke-width="2" />
              <path d="M18 80h108M40 90h30M52 110h40M72 100v10" stroke="currentColor" stroke-width="2" stroke-linecap="round" />
              <circle cx="72" cy="54" r="18" class="fill-base-content/5" />
              <path v-if="feedbackState.kind === 'empty'" d="m68 46 12 8-12 8V46Z" fill="currentColor" stroke="currentColor" stroke-linejoin="round" />
              <g v-else-if="feedbackState.kind === 'loading'" stroke="currentColor" stroke-width="2" stroke-linecap="round">
                <circle cx="72" cy="54" r="10" />
                <path d="M72 48v6l4 3" />
              </g>
              <g v-else stroke="currentColor" stroke-width="2.5" stroke-linecap="round">
                <path d="M72 44v12M72 63v.5" />
              </g>
            </svg>
            <h3 class="text-base-content m-0 text-base font-semibold">
              {{ feedbackState.title }}
            </h3>
            <p class="text-base-content/70 mt-2 mb-0 max-w-xs text-sm leading-relaxed">
              {{ feedbackState.description }}
            </p>
          </div>
          <details v-if="feedbackState.kind === 'error'" class="w-full max-w-md text-sm">
            <summary :class="styles.summary" class="mx-auto w-fit">
              错误详情
            </summary>
            <div class="mt-3 space-y-2 [overflow-wrap:anywhere]">
              <p v-if="source.current.value?.name" class="m-0">
                {{ source.current.value.name }}
              </p>
              <pre class="m-0 font-mono text-xs whitespace-pre-wrap">{{ errorMessage }}</pre>
            </div>
          </details>
        </div>
      </div>

      <div v-else :class="scrollbar()" class="min-h-0 flex-1 space-y-6 overflow-y-auto px-5 pt-3 pb-5 text-sm select-text">
        <section v-if="hasLoadError" role="alert" aria-label="播放错误" class="border-error/40 border-l-2 pl-4">
          <h3 class="m-0 font-medium">
            播放遇到问题
          </h3>
          <p class="text-base-content/70 mt-1 mb-2">
            关闭面板后可尝试切换视频源。
          </p>
          <details>
            <summary :class="styles.summary">
              错误详情
            </summary>
            <pre class="mt-2 font-mono text-xs [overflow-wrap:anywhere] whitespace-pre-wrap">{{ errorMessage }}</pre>
          </details>
        </section>

        <section aria-label="播放信息">
          <h3 :class="styles.heading">
            播放信息
          </h3>
          <PlaybackOverview :items="overviewItems" :url="source.current.value?.url" />
        </section>

        <section v-if="hasStreams" aria-label="媒体流">
          <h3 :class="styles.heading">
            媒体流 <span class="text-base-content/70 ml-1 text-xs font-normal">{{ streams.length }}</span>
          </h3>
          <div class="divide-base-content/10 divide-y">
            <section
              v-for="stream in streams"
              :key="stream.id"
              :aria-label="`${streamTypeName(stream.mediaType)} · ID ${stream.id}`"
              class="py-3 first:pt-0 last:pb-0"
            >
              <div :class="styles.row" class="mb-2">
                <h4 class="m-0 font-medium">
                  {{ streamTypeName(stream.mediaType) }}
                </h4>
                <div class="flex min-w-0 flex-wrap items-center gap-2">
                  <span class="text-base-content/70 font-mono text-xs">ID {{ stream.id }}</span>
                  <span v-if="isActiveStream(stream.id)" class="bg-base-content/10 text-base-content rounded px-2 py-0.5 text-xs font-medium">使用中</span>
                </div>
              </div>
              <dl class="m-0 space-y-1.5">
                <div v-for="(value, label) in getStreamProperties(stream)" :key="label" :class="styles.row">
                  <dt :class="styles.label">
                    {{ label }}
                  </dt>
                  <dd :class="styles.value">
                    {{ value }}
                  </dd>
                </div>
              </dl>
            </section>
          </div>
        </section>

        <section v-if="hasStats" aria-label="原始统计">
          <h3 :class="styles.heading">
            原始统计
          </h3>
          <dl class="mt-3 mb-0 space-y-2">
            <div v-for="(value, key) in statsItems" :key="key" :class="styles.row">
              <dt class="font-mono text-xs" :class="[styles.label]">
                {{ key }}
              </dt>
              <dd class="font-mono tabular-nums" :class="[styles.value]">
                {{ value ?? '未知' }}
              </dd>
            </div>
            <div v-if="hasAudioVideoTimes" :class="styles.row">
              <dt :class="styles.label">
                音画时间差（A−V）
              </dt>
              <dd class="font-mono tabular-nums" :class="[styles.value]">
                {{ audioVideoTimeDiff }}
              </dd>
            </div>
          </dl>
        </section>
      </div>
    </section>
  </Dialog>
</template>

<script setup lang="ts">
import { Button, Dialog, DialogHeader, scrollbar } from '@115master/ui'
import { computed } from 'vue'
import { PlayerCoreType } from '@/components/XPlayer/hooks/playerCore/types'
import { usePlayerContext } from '@/components/XPlayer/hooks/usePlayerProvide'
import { I, Icon } from '@/icons'
import { clsx } from '@/utils/clsx'
import PlaybackOverview from './PlaybackOverview.vue'

const styles = clsx({
  heading: 'text-base-content m-0 mb-3 text-sm font-semibold',
  summary: 'text-base-content/80 hover:text-base-content focus-visible:outline-primary cursor-pointer rounded py-2 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2',
  row: 'grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] items-baseline gap-x-4 gap-y-1 sm:grid-cols-[10rem_minmax(0,1fr)]',
  label: 'text-base-content/70 min-w-0 [overflow-wrap:anywhere]',
  value: 'text-base-content m-0 min-w-0 [overflow-wrap:anywhere]',
})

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

/** ==================== Source 信息 ==================== */
const overviewItems = computed(() => {
  const items: Record<string, string> = {}
  const current = source.current.value
  const core = playerCore.value
  const stats = statsItems.value
  if (current?.name)
    items['视频源'] = current.name
  if (current?.extension)
    items['文件格式'] = current.extension

  const width = positiveNumber(core?.videoWidth) ?? positiveNumber(stats.width)
  const height = positiveNumber(core?.videoHeight) ?? positiveNumber(stats.height)
  if (width && height)
    items['分辨率'] = `${width} × ${height}`
  if (typeof stats.videocodec === 'string' && stats.videocodec)
    items['视频编码'] = stats.videocodec
  if (typeof stats.audiocodec === 'string' && stats.audiocodec)
    items['音频编码'] = stats.audiocodec
  const framerate = stats.videoRenderFramerate
  if (typeof framerate === 'number' && Number.isFinite(framerate) && framerate >= 0)
    items['播放帧率'] = `${Number(framerate.toFixed(2))} 帧/秒`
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
/** 是否有流 */
const hasStreams = computed(() => {
  if (!playerCore.value)
    return false
  const core = playerCore.value as unknown as {
    type?: PlayerCoreType
    streams?: Array<StreamInfo>
  }
  return (
    core.type === PlayerCoreType.AvPlayer
    && core.streams !== undefined
    && core.streams.length > 0
  )
})

/** 获取所有流 */
const streams = computed((): Array<StreamInfo> => {
  if (!playerCore.value)
    return []
  const core = playerCore.value as unknown as { streams?: Array<StreamInfo> }
  return core.streams ?? []
})

/** 判断是否是活动流 */
function isActiveStream(id: number): boolean {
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
    const metadata = stream.metadata as Record<string, string>
    Object.entries(metadata).forEach(([key, value]) => {
      const labels: Record<string, string> = { title: '标题', language: '语言' }
      properties[labels[key] ?? key] = value
    })
  }

  return properties
}

// ==================== Stats 信息 ====================
/** 是否有播放信息 */
const hasStats = computed(() => {
  if (!playerCore.value)
    return false
  const core = playerCore.value as unknown as {
    stats?: Record<string, unknown>
  }
  return !!core.stats && Object.keys(core.stats).length > 0
})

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
  return hasStreams.value || hasStats.value || !!(core?.loaded || core?.canplay)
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
</script>
