// @vitest-environment jsdom

import type { PlaybackEvent, SeekResult, VideoSource } from '@115master/player-session'
import type { PlayerContext } from '../../../hooks/usePlayerProvide'
import { EVENTS, PlayerCoreType } from '@115master/player-session'
import { normalizeShortcutsPreference } from '@115master/shared/shortcuts'
import { ModalHost } from '@115master/ui'
import { afterEach, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, provide, ref, shallowReactive, shallowRef } from 'vue'
import { PlayerSymbol } from '../../../hooks/usePlayerProvide'
import XPlayer from '../../../XPlayer'
import ResumePlayback from '../ResumePlayback'

const apps: ReturnType<typeof createApp>[] = []

afterEach(async () => {
  apps.splice(0).forEach(app => app.unmount())
  await nextTick()
  document.body.replaceChildren()
  vi.restoreAllMocks()
})

function mountResumePlayback(options: {
  seconds: number
  duration: number
  mediaId?: string
  canplay?: boolean
  seek?: (seconds: number) => Promise<SeekResult>
  onRestored?: (event: { mediaId: string, seconds: number }) => void
}) {
  const host = document.createElement('div')
  document.body.append(host)
  const seek = vi.fn(options.seek ?? (async () => 'completed' as const))
  const core = shallowReactive({
    canplay: options.canplay ?? true,
    manualStart: 'none' as const,
    duration: options.duration,
    seek,
  })
  const controlsVisible = ref(true)
  const context = {
    controls: {
      lastBottomControlOffsets: shallowRef({ transport: 48, full: 72 }),
      visible: controlsVisible,
    },
    logger: { warn: vi.fn() },
    pictureInPicture: { isPip: ref(false) },
    playerCore: shallowRef(core),
    progressBar: { isDragging: ref(false), isPreviewVisible: ref(false) },
    rootProps: shallowReactive({
      mediaId: options.mediaId ?? 'media-1',
      onRestored: options.onRestored,
    }),
    source: {
      isSwitching: ref(false),
      recovery: ref(undefined),
      isInterrupt: ref(false),
      fatalError: ref(undefined),
    },
  } as unknown as PlayerContext

  const seconds = ref(options.seconds)
  const app = createApp({
    setup() {
      provide(PlayerSymbol, context)
      return () => h(ResumePlayback, { seconds: seconds.value })
    },
  })
  apps.push(app)
  app.mount(host)
  return { host, core, seek, seconds, controlsVisible }
}

it('控制栏隐藏时隐藏恢复按钮，控制栏再次显示时恢复按钮', async () => {
  const { host, controlsVisible } = mountResumePlayback({ seconds: 42, duration: 200 })
  expect(host.querySelector('button')).not.toBeNull()

  controlsVisible.value = false
  await nextTick()
  expect(host.querySelector('button')).toBeNull()

  controlsVisible.value = true
  await nextTick()
  expect(host.querySelector('button')).not.toBeNull()
})

it('恢复位置距离片尾不超过 5 秒时隐藏按钮，超过 5 秒时显示', async () => {
  const { host, core, seconds } = mountResumePlayback({ seconds: 95, duration: 100 })
  expect(host.querySelector('button')).toBeNull()

  seconds.value = 98
  await nextTick()
  expect(host.querySelector('button')).toBeNull()

  seconds.value = 94.9
  await nextTick()
  expect(host.querySelector('button')).not.toBeNull()

  core.duration = 99
  await nextTick()
  expect(host.querySelector('button')).toBeNull()
})

it('点击恢复按钮跳转完成后回调 onRestored 并隐藏按钮', async () => {
  const onRestored = vi.fn()
  const { host, seek } = mountResumePlayback({
    seconds: 42,
    duration: 200,
    mediaId: 'video-42',
    onRestored,
  })

  const button = host.querySelector<HTMLButtonElement>('button')!
  expect(button).not.toBeNull()
  button.click()

  await vi.waitFor(() => {
    expect(onRestored).toHaveBeenCalledExactlyOnceWith({ mediaId: 'video-42', seconds: 42 })
  })
  expect(seek).toHaveBeenCalledExactlyOnceWith(42)
  expect(host.querySelector('button')).toBeNull()
})

it('恢复跳转被取消时不触发 onRestored 且按钮保持可见', async () => {
  const onRestored = vi.fn()
  const { host, seek } = mountResumePlayback({
    seconds: 42,
    duration: 200,
    seek: async () => 'cancelled',
    onRestored,
  })

  const button = host.querySelector<HTMLButtonElement>('button')!
  button.click()

  await vi.waitFor(() => expect(seek).toHaveBeenCalledOnce())
  await nextTick()
  expect(onRestored).not.toHaveBeenCalled()
  expect(host.querySelector('button')).not.toBeNull()
})

it('播放器将暂停事件透传给 onPaused 并携带最新时间', async () => {
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {})

  const host = document.createElement('div')
  document.body.append(host)
  const onPaused = vi.fn<(event: PlaybackEvent) => void>()
  const sources = ref<VideoSource[]>([
    {
      name: '1080P',
      url: '/demo.mp4',
      type: 'auto',
      extension: 'mp4',
      quality: 1080,
    },
  ])

  const app = createApp({
    setup() {
      return () => h(ModalHost, null, {
        default: () => h(XPlayer, {
          mediaId: 'episode-7',
          preferredCore: PlayerCoreType.Native,
          sources,
          showPlaylist: false,
          volume: 80,
          muted: false,
          playbackRate: 1,
          subtitles: ref(null),
          subtitlesReady: ref(true),
          subtitlesLoading: ref(false),
          autoLoadThumbnails: false,
          autoPlay: false,
          disabledHDR: false,
          thumbnailsSamplingInterval: 30,
          shortcutsPreference: normalizeShortcutsPreference(undefined),
          longPressPlaybackRate: 2,
          seekSeconds: 5,
          highSpeedSeekSeconds: 30,
          percentageSeek: 10,
          onPaused,
        }, {
          headerLeft: () => null,
          headerRight: () => null,
        }),
      })
    },
  })
  apps.push(app)
  app.mount(host)

  const video = await vi.waitFor(() => {
    const element = host.querySelector('video')
    expect(element).not.toBeNull()
    return element!
  })
  Object.defineProperty(video, 'duration', { configurable: true, value: 300 })
  video.dispatchEvent(new Event('loadedmetadata'))
  await nextTick()

  video.currentTime = 37.5
  video.dispatchEvent(new Event('pause'))

  await vi.waitFor(() => {
    expect(onPaused).toHaveBeenCalledExactlyOnceWith({
      kind: EVENTS.PAUSED,
      mediaId: 'episode-7',
      seconds: 37.5,
    })
  })
})
