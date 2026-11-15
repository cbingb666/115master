import type { PlayerContext } from '@/components/XPlayer/hooks/usePlayerProvide'
import type { Subtitle, ThumbnailPreview, ThumbnailRequest, VideoSource } from '@/components/XPlayer/types'
import type { FrameData } from '@/utils/clipper/DecoderFlow'
import { expect, fireEvent, spyOn, waitFor, within } from 'storybook/test'
import { onScopeDispose, provide, ref, shallowRef } from 'vue'
import ProgressBar from '@/components/XPlayer/components/Controls/ProgressBar'
import { PlayerSymbol } from '@/components/XPlayer/hooks/usePlayerProvide'
import { useProgressBar } from '@/components/XPlayer/hooks/useProgressBar'
import { M3U8ClipperNew } from '@/utils/clipper/m3u8Clipper'
import { normalizePlayerPreferences } from '@/utils/playerPreferences'
import preview from '../../../.storybook/preview'
import { useDataThumbnails } from './data/useThumbnails'

const meta = preview.type<{ args: { debugMode: boolean, playbackDuration: number, deferAbort: boolean } }>().meta({
  title: 'App/ThumbnailPrefetch',
  component: ProgressBar,
  tags: ['autodocs', 'test'],
  args: { debugMode: false, playbackDuration: 320, deferAbort: false },
  parameters: {
    controls: { disable: true },
    docs: { description: { component: '真实进度条与区域预取调度的集成场景，仅以可控抽帧代替网络视频。' } },
  },
  render: args => ({
    components: { ProgressBar },
    setup() {
      const started = ref(0)
      const active = ref(0)
      const peakActive = ref(0)
      const ready = ref(false)
      const pending = new Map<number, () => void>()
      const jobs = new Set<symbol>()
      let firstTime: number | undefined
      const random = Math.random
      let randomRestored = false
      const restoreRandom = () => {
        if (randomRestored)
          return
        Math.random = random
        randomRestored = true
      }
      const open = spyOn(M3U8ClipperNew.prototype, 'open').mockImplementation(async function (this: M3U8ClipperNew) {
        this.hlsIo.duration = 320
        this.hlsIo.segments = Array.from({ length: 160 }, (_, index) => ({
          timestamp: index * 2,
          endTime: (index + 1) * 2,
          duration: 2,
          url: `https://example.test/${index}.ts`,
          uri: `${index}.ts`,
          timeline: 0,
          presentationTimeline: { time: 0, originTimestamp: 0 },
        }))
      })
      const seek = spyOn(M3U8ClipperNew.prototype, 'seekBatch').mockImplementation(({ requests }) => {
        const job = Symbol('decode-job')
        jobs.add(job)
        started.value++
        active.value = jobs.size
        peakActive.value = Math.max(peakActive.value, active.value)
        const frames = requests.map(({ time, signal }) => {
          const result = new Promise<FrameData | undefined>((resolve, reject) => {
            firstTime ??= time
            function remove() {
              pending.delete(time)
              signal?.removeEventListener('abort', abort)
            }
            function abort() {
              if (args.deferAbort)
                return
              remove()
              reject(signal?.reason)
            }
            pending.set(time, () => {
              remove()
              const image = document.createElement('canvas')
              image.width = 320
              image.height = 180
              resolve({ videoFrame: new VideoFrame(image, { timestamp: time * 1e6 }), frameTime: time, seekTime: time, consumedTime: 1 })
            })
            signal?.addEventListener('abort', abort, { once: true })
            if (signal?.aborted)
              abort()
          })
          return { time, result }
        })
        const finished = Promise.allSettled(frames.map(frame => frame.result)).then(() => {
          jobs.delete(job)
          active.value = jobs.size
        })
        return { frames, finished }
      })
      const preferences = shallowRef(normalizePlayerPreferences({ autoLoadThumbnails: false, thumbnailQuality: 'low' }))
      const debugEnabled = shallowRef(args.debugMode)
      const data = useDataThumbnails(preferences, debugEnabled)
      const sources = shallowRef<VideoSource[]>([{ type: 'hls', quality: 360, url: 'https://example.test/preview.m3u8', name: '360P', extension: 'm3u8' }])
      Math.random = () => 0.5
      void data.initialize('preview-fixture', sources.value, 2).then(() => {
        restoreRandom()
        ready.value = true
      })
      const onThumbnailRequest: ThumbnailRequest = options => data.onThumbnailRequest({ id: 'preview-fixture', ...options })
      const rootRef = shallowRef<HTMLElement | null>(null)
      const context = {
        refs: { rootRef },
        rootProps: { get thumbnailDebug() { return data.debug.value }, sources, onThumbnailRequest, onThumbnailPreview: (preview: ThumbnailPreview) => data.observePreview('preview-fixture', preview) },
        source: { list: sources },
        subtitles: { current: shallowRef<Subtitle | null>(null), delay: shallowRef(0) },
        playerCore: shallowRef({ canplay: true, currentTime: 0, duration: args.playbackDuration, paused: false, pause: async () => {}, play: async () => {}, seek: async () => {}, getRenderElement: () => null }),
        controls: { setDragging: () => {}, setDisabledHideOnMouseLeave: () => {} },
      } as unknown as PlayerContext
      context.progressBar = useProgressBar(context)
      provide(PlayerSymbol, context)
      onScopeDispose(() => {
        data.destory()
        seek.mockRestore()
        open.mockRestore()
        restoreRandom()
      })
      const completeForeground = () => {
        const sample = data.debug.value?.samples.find(sample => sample.state === 'foreground')
        if (sample)
          pending.get(sample.time)?.()
      }
      const completeBackground = () => [...pending].find(([time]) => time !== firstTime)?.[1]()
      const completeFirst = () => firstTime === undefined ? undefined : pending.get(firstTime)?.()
      return { args, debugEnabled, rootRef, started, active, peakActive, ready, completeForeground, completeBackground, completeFirst, complete: () => [...pending.values()].forEach(finish => finish()) }
    },
    template: `
      <div ref="rootRef" data-app-player class="relative flex min-h-96 flex-col justify-end gap-4 p-8">
        <div data-app-player-scrub-preview-host class="pointer-events-none absolute inset-0"></div>
        <ProgressBar />
      </div>
      <div class="flex flex-wrap items-center gap-4">
        <output aria-label="初始化状态">{{ ready ? '就绪' : '准备中' }}</output>
        <output aria-label="已启动抽帧">{{ started }}</output>
        <output aria-label="正在抽帧">{{ active }}</output>
        <button class="btn" @click="complete">完成当前抽帧</button>
        <button v-if="args.debugMode" class="btn" @click="debugEnabled = !debugEnabled">{{ debugEnabled ? '关闭调试模式' : '开启调试模式' }}</button>
        <template v-if="args.deferAbort">
          <output aria-label="最高抽帧并发">{{ peakActive }}</output>
          <button class="btn" @click="completeBackground">完成一张后台抽帧</button>
          <button class="btn" @click="completeForeground">完成前台抽帧</button>
          <button class="btn" @click="completeFirst">完成首个抽帧</button>
        </template>
      </div>
    `,
  }),
})

export const Default = meta.story({ name: '连续移动时区域预取' })

Default.test('连续滑过未缓存位置时仍保留区域预取，并在完成后继续补充', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  await waitFor(() => expect(canvas.getByRole('status', { name: '初始化状态' })).toHaveTextContent('就绪'))
  const track = canvasElement.querySelector<HTMLElement>('[data-app-player-progress-track]')!
  const bounds = track.getBoundingClientRect()
  const pointer = (time: number) => ({ clientX: bounds.left + bounds.width * time / 320, clientY: bounds.top + 1 })
  const active = canvas.getByRole('status', { name: '正在抽帧' })
  const started = canvas.getByRole('status', { name: '已启动抽帧' })
  await fireEvent.mouseEnter(track)
  await fireEvent.mouseMove(track, pointer(161))
  await waitFor(() => expect(Number(active.textContent)).toBeGreaterThan(0))
  await fireEvent.click(canvas.getByRole('button', { name: '完成当前抽帧' }))
  await waitFor(() => expect(active).toHaveTextContent('3'))
  for (let time = 165; time <= 177; time += 2) {
    await new Promise<void>((resolve) => {
      requestAnimationFrame(() => {
        void fireEvent.mouseMove(track, pointer(time))
        resolve()
      })
    })
  }
  await new Promise(requestAnimationFrame)
  await expect(Number(active.textContent)).toBeGreaterThan(1)
  const before = Number(started.textContent)
  await fireEvent.click(canvas.getByRole('button', { name: '完成当前抽帧' }))
  await waitFor(() => expect(Number(started.textContent)).toBeGreaterThan(before))
  await expect(Number(active.textContent)).toBeGreaterThan(1)
  await fireEvent.mouseLeave(track)
})

Default.test('连续拖动等待前台画面时仍按最新光标补充区域预取', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  await waitFor(() => expect(canvas.getByRole('status', { name: '初始化状态' })).toHaveTextContent('就绪'))
  const track = canvasElement.querySelector<HTMLElement>('[data-app-player-progress-track]')!
  const bounds = track.getBoundingClientRect()
  const pointer = (time: number) => ({ clientX: bounds.left + bounds.width * time / 320, clientY: bounds.top + 1 })
  const active = canvas.getByRole('status', { name: '正在抽帧' })
  const started = canvas.getByRole('status', { name: '已启动抽帧' })
  await fireEvent.mouseEnter(track)
  await fireEvent.mouseMove(track, pointer(161))
  await waitFor(() => expect(Number(active.textContent)).toBeGreaterThan(0))
  await fireEvent.click(canvas.getByRole('button', { name: '完成当前抽帧' }))
  await waitFor(() => expect(active).toHaveTextContent('3'))
  await fireEvent.mouseDown(track, pointer(165))
  for (let time = 171; time <= 183; time += 2) {
    await new Promise<void>((resolve) => {
      requestAnimationFrame(() => {
        void fireEvent.mouseMove(document, pointer(time))
        resolve()
      })
    })
  }
  await new Promise(requestAnimationFrame)
  await expect(Number(active.textContent)).toBeGreaterThan(1)
  const before = Number(started.textContent)
  await fireEvent.click(canvas.getByRole('button', { name: '完成当前抽帧' }))
  await waitFor(() => expect(Number(started.textContent)).toBeGreaterThan(before))
  await expect(Number(active.textContent)).toBeGreaterThan(1)
  await fireEvent.mouseUp(document, pointer(183))
  await fireEvent.mouseLeave(track)
  await waitFor(() => expect(active).toHaveTextContent('0'))
})

export const Debug = meta.story({ name: '实时采样调试', args: { debugMode: true } })

Debug.test('刻度随悬停预取和缓存更新，切换调试显示不改变在途任务', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  await waitFor(() => expect(canvas.getByRole('status', { name: '初始化状态' })).toHaveTextContent('就绪'))
  const ruler = canvas.getByRole('group', { name: '预览图采样刻度' })
  await expect(within(ruler).getByText('160 个采样点')).toBeVisible()
  await expect(within(ruler).getByText('未请求 160', { exact: true })).toBeVisible()
  const track = canvasElement.querySelector<HTMLElement>('[data-app-player-progress-track]')!
  const bounds = track.getBoundingClientRect()
  const pointer = (time: number) => ({ clientX: bounds.left + bounds.width * time / 320, clientY: bounds.top + 1 })
  await fireEvent.mouseEnter(track)
  await fireEvent.mouseMove(track, pointer(161))
  await waitFor(() => expect(within(ruler).getByText(/预测生成 [1-4]$/, { exact: true })).toBeVisible())
  await expect(within(ruler).getByText(/预测 97～225s/)).toBeVisible()
  await fireEvent.click(canvas.getByRole('button', { name: '完成当前抽帧' }))
  await waitFor(() => expect(within(ruler).getByText(/已缓存 [1-9]/)).toBeVisible())
  await waitFor(() => expect(canvas.getByRole('status', { name: '正在抽帧' })).toHaveTextContent('3'))
  const started = canvas.getByRole('status', { name: '已启动抽帧' }).textContent
  await fireEvent.click(canvas.getByRole('button', { name: '关闭调试模式' }))
  await waitFor(() => expect(canvas.queryByRole('group', { name: '预览图采样刻度' })).not.toBeInTheDocument())
  await expect(canvas.getByRole('status', { name: '正在抽帧' })).toHaveTextContent('3')
  await fireEvent.click(canvas.getByRole('button', { name: '开启调试模式' }))
  await waitFor(() => expect(canvas.getByRole('group', { name: '预览图采样刻度' })).toBeVisible())
  await expect(canvas.getByRole('status', { name: '已启动抽帧' })).toHaveTextContent(started ?? '')
  await expect(within(canvas.getByRole('group', { name: '预览图采样刻度' })).getByText(/已缓存 [1-9]/)).toBeVisible()
  await fireEvent.mouseDown(track, pointer(201))
  await waitFor(() => expect(within(canvas.getByRole('group', { name: '预览图采样刻度' })).getByText(/前台生成 [1-4]$/, { exact: true })).toBeVisible())
  await fireEvent.click(canvas.getByRole('button', { name: '完成当前抽帧' }))
  await fireEvent.mouseUp(document, pointer(201))
  await fireEvent.mouseLeave(track)
})

export const DifferentDurations = Debug.extend({ name: '播放源与预览源时长不同', args: { playbackDuration: 360 } })

DifferentDurations.test('采样点按播放器时间轴定位，与进度条同一时刻对齐', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  await waitFor(() => expect(canvas.getByRole('status', { name: '初始化状态' })).toHaveTextContent('就绪'))
  const track = canvasElement.querySelector<HTMLElement>('[data-app-player-progress-track]')!
  const tick = canvasElement.querySelector<HTMLElement>('[data-app-thumbnail-sample="161"]')!
  const bounds = track.getBoundingClientRect()
  const mark = tick.getBoundingClientRect()
  await expect(Math.abs((mark.left + mark.right) / 2 - (bounds.left + bounds.width * 161 / 360))).toBeLessThan(0.75)
})

export const ShorterPlayback = Debug.extend({ name: '预览源超过播放范围', args: { playbackDuration: 300 } })

ShorterPlayback.test('超出播放范围的采样点被裁切，不堆叠到时间轴末端', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  await waitFor(() => expect(canvas.getByRole('status', { name: '初始化状态' })).toHaveTextContent('就绪'))
  const track = canvasElement.querySelector<HTMLElement>('[data-app-player-progress-track]')!
  const tick = canvasElement.querySelector<HTMLElement>('[data-app-thumbnail-sample="319"]')!
  await expect(tick.getBoundingClientRect().left).toBeGreaterThan(track.getBoundingClientRect().right)
  const visible = await new Promise<boolean>((resolve) => {
    const observer = new IntersectionObserver(([entry]) => {
      observer.disconnect()
      resolve(entry!.isIntersecting)
    })
    observer.observe(tick)
  })
  await expect(visible).toBe(false)
})

export const LatestDrag = Debug.extend({ name: '旧任务未结算时优先预览最新位置', args: { deferAbort: true } })

LatestDrag.test('旧位置仍未完成时生成最新预览，同采样点复用且并发不超过四路', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  await waitFor(() => expect(canvas.getByRole('status', { name: '初始化状态' })).toHaveTextContent('就绪'))
  const track = canvasElement.querySelector<HTMLElement>('[data-app-player-progress-track]')!
  const bounds = track.getBoundingClientRect()
  const pointer = (time: number) => ({ clientX: bounds.left + bounds.width * time / 320, clientY: bounds.top + 1 })
  await fireEvent.mouseEnter(track)
  await fireEvent.mouseDown(track, pointer(161))
  await waitFor(() => expect(canvasElement.querySelector('[data-app-thumbnail-sample="161"]')).toHaveAttribute('data-state', 'foreground'))
  await expect(canvas.getByRole('status', { name: '正在抽帧' })).toHaveTextContent('3')
  await fireEvent.mouseMove(document, pointer(241))
  await waitFor(() => expect(canvasElement.querySelector('[data-app-thumbnail-sample="161"]')).toHaveAttribute('data-state', 'cancelling'))
  await waitFor(() => expect(canvasElement.querySelector('[data-app-thumbnail-sample="241"]')).toHaveAttribute('data-state', 'foreground'))
  await expect(canvas.getByRole('status', { name: '正在抽帧' })).toHaveTextContent('4')
  await expect(canvasElement.querySelector('[data-app-thumbnail-sample="161"]')).toHaveAttribute('data-state', 'cancelling')
  const started = canvas.getByRole('status', { name: '已启动抽帧' }).textContent
  await fireEvent.mouseMove(document, pointer(241.2))
  await new Promise(requestAnimationFrame)
  await waitFor(() => expect(canvasElement.querySelector('[data-app-thumbnail-sample="241"]')).toHaveAttribute('data-state', 'foreground'))
  await expect(canvas.getByRole('status', { name: '已启动抽帧' })).toHaveTextContent(started ?? '')
  await fireEvent.click(canvas.getByRole('button', { name: '完成前台抽帧' }))
  await waitFor(() => expect(canvas.getByRole('img', { name: '拖动预览' })).toBeVisible())
  const caption = canvasElement.querySelector('[data-app-player-preview-caption]')!
  await waitFor(() => expect(caption).toHaveTextContent('04:01'))
  await fireEvent.click(canvas.getByRole('button', { name: '完成首个抽帧' }))
  await waitFor(() => expect(canvasElement.querySelector('[data-app-thumbnail-sample="161"]')).toHaveAttribute('data-state', 'idle'))
  await expect(caption).toHaveTextContent('04:01')
  await expect(canvas.getByRole('status', { name: '最高抽帧并发' })).toHaveTextContent('4')
  await fireEvent.mouseUp(document, pointer(241.2))
  await fireEvent.mouseLeave(track)
  await fireEvent.click(canvas.getByRole('button', { name: '完成当前抽帧' }))
  await waitFor(() => expect(canvas.getByRole('status', { name: '正在抽帧' })).toHaveTextContent('0'))
})
