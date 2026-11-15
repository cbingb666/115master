import type { PlayerContext } from '@/components/XPlayer/hooks/usePlayerProvide'
import type { Subtitle, ThumbnailRequest } from '@/components/XPlayer/types'
import { expect, fireEvent, waitFor, within } from 'storybook/test'
import { onMounted, onScopeDispose, provide, shallowRef } from 'vue'
import ProgressBar from '@/components/XPlayer/components/Controls/ProgressBar'
import { EventMitt } from '@/components/XPlayer/events'
import { useNativePlayerCore } from '@/components/XPlayer/hooks/playerCore/useNativePlayerCore'
import { usePlayerCoreDecorator } from '@/components/XPlayer/hooks/playerCore/usePlayerCore'
import { PlayerSymbol } from '@/components/XPlayer/hooks/usePlayerProvide'
import { useProgressBar } from '@/components/XPlayer/hooks/useProgressBar'
import nativeVideoUrl from '@/utils/clipper/__tests__/fixtures/timeline/native-30fps.mp4?url'
import firstSegmentUrl from '@/utils/clipper/__tests__/fixtures/timeline/segment-00.mpegts?url'
import secondSegmentUrl from '@/utils/clipper/__tests__/fixtures/timeline/segment-01.mpegts?url'
import thirdSegmentUrl from '@/utils/clipper/__tests__/fixtures/timeline/segment-02.mpegts?url'
import playlist from '@/utils/clipper/__tests__/fixtures/timeline/video.m3u8?raw'
import { M3U8ClipperNew } from '@/utils/clipper/m3u8Clipper'
import preview from '../../../.storybook/preview'

const duration = 5.7

const meta = preview.type<{ args: { firstFramePriority: boolean } }>().meta({
  title: 'Integrations/ThumbnailTimeline',
  component: ProgressBar,
  tags: ['autodocs', 'test'],
  args: { firstFramePriority: true },
  parameters: {
    controls: { disable: true },
    docs: { description: { component: '使用本地测试视频验证预览画面、时间标签和跳转位置。真实 MPEG-TS 解复用与 WebCodecs 解码保留跨分片的展示时间，不以播放列表分片起点替代画面时间。' } },
  },
  render: args => ({
    components: { ProgressBar },
    setup() {
      const rootRef = shallowRef<HTMLElement | null>(null)
      const ready = shallowRef(false)
      const error = shallowRef('')
      const seekTime = shallowRef(0)
      const frameTime = shallowRef<number>()
      const paused = shallowRef(false)
      const controller = new AbortController()
      const bitmaps = new Set<ImageBitmap>()
      const urls = [firstSegmentUrl, secondSegmentUrl, thirdSegmentUrl]
      const source = urls.reduce((text, url, index) => text.replace(`segment-0${index}.mpegts`, new URL(url, location.href).href), playlist)
      const playlistUrl = URL.createObjectURL(new Blob([source], { type: 'application/vnd.apple.mpegurl' }))
      const clipper = new M3U8ClipperNew({ url: playlistUrl })
      const opened = clipper.open(controller.signal).then(() => {
        ready.value = true
      })
      void opened.catch((reason: unknown) => {
        if (!controller.signal.aborted)
          error.value = reason instanceof Error ? reason.message : String(reason)
      })

      const onThumbnailRequest: ThumbnailRequest = async ({ time, type, signal }) => {
        if (type === 'Cache')
          return undefined
        await opened
        signal?.throwIfAborted()
        const result = await clipper.seek(time, args.firstFramePriority, 1, undefined, signal)
        if (!result)
          return undefined
        try {
          const img = await createImageBitmap(result.videoFrame)
          if (signal?.aborted || controller.signal.aborted) {
            img.close()
            return undefined
          }
          bitmaps.add(img)
          frameTime.value = result.frameTime
          return { img, frameTime: result.frameTime, seekTime: time, seekBlurTime: result.frameTime, consumedTime: result.consumedTime }
        }
        finally {
          result.videoFrame.close()
        }
      }
      const context = {
        refs: { rootRef },
        rootProps: { onThumbnailRequest },
        source: { list: shallowRef([]) },
        subtitles: { current: shallowRef<Subtitle | null>(null), delay: shallowRef(0) },
        playerCore: shallowRef({
          get canplay() { return ready.value },
          get currentTime() { return seekTime.value },
          duration,
          get paused() { return paused.value },
          pause: async () => { paused.value = true },
          play: async () => { paused.value = false },
          seek: async (time: number) => { seekTime.value = time },
          getRenderElement: () => null,
        }),
        controls: { setDragging: () => {}, setDisabledHideOnMouseLeave: () => {} },
      } as unknown as PlayerContext
      context.progressBar = useProgressBar(context)
      provide(PlayerSymbol, context)
      onScopeDispose(() => {
        controller.abort()
        clipper.destroy()
        URL.revokeObjectURL(playlistUrl)
        for (const bitmap of bitmaps)
          bitmap.close()
        bitmaps.clear()
      })
      return { rootRef, ready, error, seekTime, frameTime }
    },
    template: `
      <div ref="rootRef" data-app-player class="relative flex aspect-video min-h-96 flex-col justify-end rounded-3xl bg-neutral p-8">
        <div data-app-player-scrub-preview-host class="pointer-events-none absolute inset-0"></div>
        <div class="relative"><ProgressBar /></div>
      </div>
      <div class="flex flex-wrap gap-4 p-4">
        <output aria-label="初始化状态">{{ error || (ready ? '就绪' : '准备中') }}</output>
        <output aria-label="画面时间">{{ frameTime === undefined ? '尚未预览' : frameTime.toFixed(1) }}</output>
        <output aria-label="播放位置">{{ seekTime.toFixed(1) }}</output>
      </div>
    `,
  }),
})

export const Default = meta.story({ name: '跨分片真实画面时间' })

function framePixel(image: HTMLElement) {
  if (!(image instanceof HTMLCanvasElement))
    throw new TypeError('拖动预览未绘制到画布')
  const context = image.getContext('2d')
  if (!context)
    throw new Error('无法读取预览画布')
  const scale = Math.min(image.width / 160, image.height / 90)
  const x = (image.width - 160 * scale) / 2 + 5 * scale
  const y = (image.height - 90 * scale) / 2 + 5 * scale
  return context.getImageData(x, y, 1, 1).data
}

Default.test('首次从中途预览再跨片往返，像素、时间与松手跳转保持一致', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  await waitFor(() => expect(canvas.getByRole('status', { name: '初始化状态' })).toHaveTextContent('就绪'))
  const bar = canvasElement.querySelector<HTMLElement>('[data-app-player-progress-track]')
  const caption = canvasElement.querySelector<HTMLElement>('[data-app-player-preview-caption]')
  if (!bar || !caption)
    throw new Error('进度条或预览标签未渲染')
  const bounds = bar.getBoundingClientRect()
  const pointer = (time: number) => ({ clientX: bounds.left + bounds.width * time / duration, clientY: bounds.top + 1 })
  await fireEvent.mouseDown(bar, pointer(2.1))
  try {
    const image = await canvas.findByRole('img', { name: '拖动预览' })
    for (const sample of [
      { time: 2.1, frameTime: '1.9', caption: '00:01', red: 76 },
      { time: 3.9, frameTime: '3.8', caption: '00:03', red: 152 },
      { time: 0.2, frameTime: '0.0', caption: '00:00', red: 0 },
      { time: 2.1, frameTime: '1.9', caption: '00:01', red: 76 },
    ]) {
      await fireEvent.mouseMove(document, pointer(sample.time))
      await waitFor(() => {
        expect(canvas.getByRole('status', { name: '画面时间' })).toHaveTextContent(sample.frameTime)
        expect(caption).toHaveTextContent(sample.caption)
        const pixel = framePixel(image)
        expect(Math.abs(pixel[0]! - sample.red)).toBeLessThanOrEqual(3)
        expect(pixel[1]).toBeLessThanOrEqual(3)
        expect(pixel[2]).toBeLessThanOrEqual(3)
        expect(pixel[3]).toBe(255)
      })
    }
    await fireEvent.mouseUp(document, pointer(2.1))
    await waitFor(() => expect(canvas.getByRole('status', { name: '播放位置' })).toHaveTextContent('1.9'))
  }
  finally {
    await fireEvent.mouseUp(document)
    await fireEvent.mouseLeave(bar)
  }
})

export const ExactFrame = Default.extend({ name: '精确抽帧保留 B 帧展示时间', args: { firstFramePriority: false } })

ExactFrame.test('目标之后的首张真实画面按其展示时间返回并跳转', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  await waitFor(() => expect(canvas.getByRole('status', { name: '初始化状态' })).toHaveTextContent('就绪'))
  const bar = canvasElement.querySelector<HTMLElement>('[data-app-player-progress-track]')
  const caption = canvasElement.querySelector<HTMLElement>('[data-app-player-preview-caption]')
  if (!bar || !caption)
    throw new Error('进度条或预览标签未渲染')
  const bounds = bar.getBoundingClientRect()
  const pointer = { clientX: bounds.left + bounds.width * 2.15 / duration, clientY: bounds.top + 1 }
  await fireEvent.mouseDown(bar, pointer)
  try {
    const image = await canvas.findByRole('img', { name: '拖动预览' })
    await waitFor(() => {
      expect(canvas.getByRole('status', { name: '画面时间' })).toHaveTextContent('2.2')
      expect(caption).toHaveTextContent('00:02')
      const pixel = framePixel(image)
      expect(Math.abs(pixel[0]! - 88)).toBeLessThanOrEqual(3)
      expect(pixel[3]).toBe(255)
    })
    await fireEvent.mouseUp(document, pointer)
    await waitFor(() => expect(canvas.getByRole('status', { name: '播放位置' })).toHaveTextContent('2.2'))
  }
  finally {
    await fireEvent.mouseUp(document)
    await fireEvent.mouseLeave(bar)
  }
})

export const NativeFrameBoundary = meta.story({
  name: '原生跳转保持预览帧边界',
  render: () => ({
    components: { ProgressBar },
    setup() {
      const rootRef = shallowRef<HTMLElement | null>(null)
      const mediaHost = shallowRef<HTMLDivElement | null>(null)
      const ready = shallowRef(false)
      const error = shallowRef('')
      const presentedTime = shallowRef<number>()
      const context = {
        eventMitt: new EventMitt(),
        logger: { error: () => {} },
        refs: { rootRef },
        rootProps: {},
        rootPropsVm: { muted: shallowRef(true), playbackRate: shallowRef(1), volume: shallowRef(100), autoPlay: shallowRef(false) },
        source: { list: shallowRef([]) },
        subtitles: { current: shallowRef<Subtitle | null>(null), delay: shallowRef(0) },
        playerCore: shallowRef(),
        controls: { setDragging: () => {}, setDisabledHideOnMouseLeave: () => {} },
      } as unknown as PlayerContext
      const core = usePlayerCoreDecorator(useNativePlayerCore, context)
      context.playerCore.value = core
      context.progressBar = useProgressBar(context)
      provide(PlayerSymbol, context)
      let disposed = false
      let frameRequest: number | undefined
      function observeFrame() {
        const video = core.getRenderElement()
        if (!(video instanceof HTMLVideoElement) || disposed)
          return
        frameRequest = video.requestVideoFrameCallback((_now, metadata) => {
          presentedTime.value = metadata.mediaTime
          observeFrame()
        })
      }
      onMounted(async () => {
        if (!mediaHost.value)
          return
        try {
          await core.init(mediaHost.value)
          observeFrame()
          await core.load(nativeVideoUrl, 0, false)
          ready.value = true
        }
        catch (reason) {
          if (!disposed)
            error.value = reason instanceof Error ? reason.message : String(reason)
        }
      })
      onScopeDispose(() => {
        disposed = true
        const video = core.getRenderElement()
        if (video instanceof HTMLVideoElement && frameRequest !== undefined)
          video.cancelVideoFrameCallback(frameRequest)
        void core.destroy()
      })
      return { rootRef, mediaHost, ready, error, presentedTime, seek: core.seek }
    },
    template: `
      <div ref="rootRef" data-app-player class="relative flex min-h-96 flex-col justify-end gap-4 p-8">
        <div ref="mediaHost" class="aspect-video w-full"></div>
        <ProgressBar />
      </div>
      <div class="flex flex-wrap items-center gap-3 p-4">
        <output aria-label="初始化状态">{{ error || (ready ? '就绪' : '准备中') }}</output>
        <output aria-label="实际画面时间">{{ presentedTime?.toFixed(6) ?? '尚未呈现' }}</output>
        <button class="btn" :disabled="!ready" @click="seek(2.033333)">跳到测试帧</button>
        <button class="btn" :disabled="!ready" @click="seek(2.066667)">跳到后一帧</button>
        <button class="btn" :disabled="!ready" @click="seek(0)">回到起点</button>
        <button class="btn" :disabled="!ready" @click="seek(3)">跳到终点</button>
      </div>
    `,
  }),
})

NativeFrameBoundary.test('真实 30fps 视频前后跳转与首尾跳转均不退回前一帧', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  await waitFor(() => expect(canvas.getByRole('status', { name: '初始化状态' })).toHaveTextContent('就绪'))
  const video = canvasElement.querySelector('video')
  if (!video)
    throw new Error('原生播放器缺少视频元素')
  const pixels = document.createElement('canvas')
  pixels.width = 160
  pixels.height = 90
  const pixelContext = pixels.getContext('2d')!
  const actualTime = canvas.getByRole('status', { name: '实际画面时间' })
  for (const sample of [
    { button: '跳到测试帧', time: '2.033333', bright: true },
    { button: '跳到后一帧', time: '2.066667', bright: false },
    { button: '跳到测试帧', time: '2.033333', bright: true },
    { button: '回到起点', time: '0.000000', bright: false },
    { button: '跳到终点', time: '2.966667', bright: true },
  ]) {
    await fireEvent.click(canvas.getByRole('button', { name: sample.button }))
    await waitFor(() => {
      expect(actualTime).toHaveTextContent(sample.time)
      pixelContext.drawImage(video, 0, 0)
      const red = pixelContext.getImageData(5, 5, 1, 1).data[0]!
      expect(red > 128).toBe(sample.bright)
    })
  }
  await expect(video.currentTime).toBeLessThanOrEqual(3)
})
