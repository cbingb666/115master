import type { PlayerContext } from '../../hooks/usePlayerProvide'
import type { Subtitle, ThumbnailFrame, ThumbnailRequest } from '../../types'
import { setMotionPreference, useReducedMotion } from '@115master/ui'
import { expect, fireEvent, waitFor, within } from 'storybook/test'
import { onScopeDispose, provide, shallowRef } from 'vue'
import preview from '../../../../../.storybook/preview'
import { PlayerSymbol } from '../../hooks/usePlayerProvide'
import { useProgressBar } from '../../hooks/useProgressBar'
import Loading from '../Loading'
import PlayAnimation from '../PlayAnimation'
import ProgressBar from './ProgressBar'

const backgrounds = {
  dark: 'bg-black',
  bright: 'bg-white',
  colorful: 'bg-[linear-gradient(110deg,#facc15,#22d3ee,#f43f5e,#4338ca)]',
  contrast: 'bg-[repeating-linear-gradient(110deg,#fff_0px,#fff_20px,#171717_20px,#171717_40px)]',
}

const meta = preview.type<{ args: { uncached: boolean, unavailable: boolean, deferredSeek: boolean, deferredThumbnail: boolean, generateWhileDragging: boolean, buffering: boolean, background: keyof typeof backgrounds, subtitle: string } }>().meta({
  title: 'UI/XPlayer/ProgressBar',
  component: ProgressBar,
  tags: ['autodocs', 'test'],
  args: { uncached: false, unavailable: false, deferredSeek: false, deferredThumbnail: false, generateWhileDragging: false, buffering: false, background: 'dark', subtitle: '' },
  parameters: {
    controls: { disable: true },
    docs: { description: { component: '播放进度条：悬停查看预览画面，拖动后跳转到预览位置。加载期间显示黑幕与三个点，预览完成后显示画面。' } },
  },
  render: args => ({
    components: { ProgressBar, PlayAnimation, Loading },
    setup() {
      const bitmaps = new Map<number, Promise<ImageBitmap>>()
      const seekTime = shallowRef(90)
      const paused = shallowRef(false)
      const finishSeek = shallowRef<(() => void) | null>(null)
      const finishThumbnail = shallowRef<(() => void) | null>(null)
      const rootRef = shallowRef<HTMLElement | null>(null)
      const renderElement = document.createElement('canvas')
      const onThumbnailRequest: ThumbnailRequest = async ({ time, type, signal }) => {
        if (args.deferredThumbnail) {
          if (type === 'Cache')
            return undefined
          await new Promise<void>((resolve) => {
            const finish = () => {
              signal?.removeEventListener('abort', finish)
              if (finishThumbnail.value === finish)
                finishThumbnail.value = null
              resolve()
            }
            finishThumbnail.value = finish
            signal?.addEventListener('abort', finish, { once: true })
            if (signal?.aborted)
              finish()
          })
          if (signal?.aborted)
            return undefined
        }
        if (args.generateWhileDragging) {
          if (type === 'Cache')
            return undefined
          await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
        }
        if (args.unavailable)
          return undefined
        if (args.uncached) {
          if (type === 'Cache')
            return undefined
          return new Promise<ThumbnailFrame>(() => {})
        }
        const frameTime = Math.floor(time / 30) * 30
        let image = bitmaps.get(frameTime)
        if (!image) {
          const canvas = document.createElement('canvas')
          canvas.width = 320
          canvas.height = 180
          const ctx = canvas.getContext('2d')!
          ctx.fillStyle = frameTime % 60 === 0 ? '#164e63' : '#713f12'
          ctx.fillRect(0, 0, 320, 180)
          ctx.fillStyle = '#fff'
          ctx.font = '24px sans-serif'
          ctx.fillText(`${frameTime}s`, 120, 100)
          image = createImageBitmap(canvas)
          bitmaps.set(frameTime, image)
        }
        return { img: await image, frameTime, seekTime: time, seekBlurTime: frameTime, consumedTime: 0 }
      }
      const context = {
        refs: { rootRef },
        rootProps: { onThumbnailRequest },
        source: { list: shallowRef([]) },
        subtitles: { current: shallowRef<Subtitle | null>(args.subtitle ? { id: 'sample', label: '示例字幕', kind: 'subtitles', srclang: 'zh', format: 'srt', raw: new Blob([`1\n00:05:00,000 --> 00:05:30,000\n${args.subtitle}`]) } : null), delay: shallowRef(0) },
        playerCore: shallowRef({
          canplay: true,
          get currentTime() { return seekTime.value },
          duration: 600,
          get paused() { return paused.value },
          pause: async () => { paused.value = true },
          play: async () => { paused.value = false },
          seek: async (time: number) => {
            if (args.deferredSeek)
              await new Promise<void>(resolve => finishSeek.value = resolve)
            seekTime.value = time
            finishSeek.value = null
          },
          getRenderElement: () => args.deferredSeek ? renderElement : null,
        }),
        controls: { setDragging: () => {}, setDisabledHideOnMouseLeave: () => {} },
      } as unknown as PlayerContext
      context.progressBar = useProgressBar(context)
      provide(PlayerSymbol, context)
      onScopeDispose(() => {
        finishThumbnail.value?.()
        for (const bitmap of bitmaps.values())
          void bitmap.then(image => image.close())
      })
      return { args, backgrounds, seekTime, rootRef, paused, finishSeek, finishThumbnail, videoPreviewVisible: context.progressBar.isVideoPreviewVisible }
    },
    template: `
      <div ref="rootRef" data-app-player class="relative flex aspect-video min-h-96 flex-col justify-end rounded-3xl p-8" :class="backgrounds[args.background]">
        <PlayAnimation />
        <div data-app-player-scrub-preview-host class="pointer-events-none absolute inset-0"></div>
        <Loading v-if="args.buffering && !videoPreviewVisible" />
        <div class="relative">
          <ProgressBar />
          <output aria-label="播放位置" class="self-start rounded bg-black/70 px-2 text-white">{{ seekTime }}</output>
          <output aria-label="媒体状态" class="rounded bg-black/70 px-2 text-white">{{ paused ? '暂停' : '播放' }}</output>
        </div>
      </div>
      <button v-if="finishSeek" class="btn btn-primary" @click="finishSeek()">完成跳转</button>
      <button v-if="finishThumbnail" class="btn" @click="finishThumbnail()">完成预览生成</button>
    `,
  }),
})

export const Default = meta.story({ name: '悬停与拖动预览' })

export const ContinuousDrag = meta.story({ name: '连续拖动生成预览', args: { generateWhileDragging: true } })

ContinuousDrag.test('按住并移动时持续生成新画面', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const bar = canvasElement.querySelector<HTMLElement>('[data-app-player-progress-track]')!
  const bounds = bar.getBoundingClientRect()
  const pointer = (ratio: number) => ({ clientX: Math.ceil(bounds.left + bounds.width * ratio), clientY: bounds.top + 1 })
  await fireEvent.mouseEnter(bar)
  await fireEvent.mouseDown(bar, pointer(0.2))
  const image = await canvas.findByRole('img', { name: '拖动预览' })
  if (!(image instanceof HTMLCanvasElement))
    throw new Error('视频区域预览缺少画布')
  const context = image.getContext('2d')!
  for (const [ratio, color] of [[0.2, [22, 78, 99, 255]], [0.25, [113, 63, 18, 255]], [0.3, [22, 78, 99, 255]]] as const) {
    await fireEvent.mouseMove(document, pointer(ratio))
    await waitFor(() => expect(image).toBeVisible())
    await waitFor(() => expect([...context.getImageData(5, 5, 1, 1).data]).toEqual(color))
    await expect(canvasElement.querySelector('[data-app-player-playback]')).not.toBeInTheDocument()
  }
  await fireEvent.mouseUp(document, pointer(0.3))
  await waitFor(() => expect(canvas.queryByRole('img', { name: '拖动预览' })).not.toBeInTheDocument())
})

export const RetainedPreview = meta.story({ name: '等待新图时显示黑幕', args: { deferredThumbnail: true, buffering: true, subtitle: '当前画面字幕' } })

RetainedPreview.test('等待新图时只显示黑幕与三个点，新图到达后同步时间和字幕', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const bar = canvasElement.querySelector<HTMLElement>('[data-app-player-progress-track]')!
  const bounds = bar.getBoundingClientRect()
  const pointer = (ratio: number) => ({ clientX: Math.ceil(bounds.left + bounds.width * ratio), clientY: bounds.top + 1 })
  const caption = canvasElement.querySelector<HTMLElement>('[data-app-player-preview-caption]')!
  let observer: MutationObserver | undefined
  const mismatchedTimes: string[] = []
  await fireEvent.mouseEnter(bar)
  await fireEvent.mouseDown(bar, pointer(0.5))
  try {
    await fireEvent.click(await canvas.findByRole('button', { name: '完成预览生成' }))
    const image = await canvas.findByRole('img', { name: '拖动预览' })
    if (!(image instanceof HTMLCanvasElement))
      throw new Error('视频区域预览缺少画布')
    const context = image.getContext('2d')!
    await waitFor(() => expect([...context.getImageData(5, 5, 1, 1).data]).toEqual([22, 78, 99, 255]))
    await expect(caption).toHaveTextContent('05:00')
    await waitFor(() => expect(caption).toHaveTextContent('当前画面字幕'))
    observer = new MutationObserver(() => {
      if (caption.textContent?.startsWith('07:30') && context.getImageData(5, 5, 1, 1).data[0] !== 113)
        mismatchedTimes.push(caption.textContent)
    })
    observer.observe(caption, { childList: true, characterData: true, subtree: true })

    await fireEvent.mouseMove(document, pointer(0.75))
    const finish = await canvas.findByRole('button', { name: '完成预览生成' })
    await expect(image).not.toBeVisible()
    const preview = canvasElement.querySelector<HTMLElement>('[data-app-player-scrub-preview]')!
    await expect(getComputedStyle(preview).backgroundColor).toBe('rgb(0, 0, 0)')
    await expect(caption).toHaveTextContent('05:00')
    await expect(caption).toHaveTextContent('当前画面字幕')
    await expect(canvas.getByRole('status', { name: '预览加载中' })).toBeVisible()
    await expect(canvas.getByRole('status', { name: '预览加载中' }).querySelectorAll('span')).toHaveLength(3)
    await expect(canvas.queryByRole('status', { name: '正在缓冲' })).not.toBeInTheDocument()

    await fireEvent.click(finish)
    await waitFor(() => expect([...context.getImageData(5, 5, 1, 1).data]).toEqual([113, 63, 18, 255]))
    await expect(caption).toHaveTextContent('07:30')
    await expect(caption).not.toHaveTextContent('当前画面字幕')
    await expect(mismatchedTimes).toEqual([])

    await fireEvent.mouseMove(document, pointer(0.9))
    await canvas.findByRole('button', { name: '完成预览生成' })
    await expect(caption).toHaveTextContent('07:30')
    await fireEvent.mouseUp(document, pointer(0.9))
    await waitFor(() => expect(canvas.getByRole('status', { name: '播放位置' })).toHaveTextContent('450'))
  }
  finally {
    observer?.disconnect()
    await fireEvent.mouseUp(document)
    await fireEvent.mouseLeave(bar)
  }
})

export const BrightBackground = meta.story({ name: '高亮画面', args: { background: 'bright' } })

export const ColorfulBackground = meta.story({ name: '鲜艳画面', args: { background: 'colorful' } })

export const ContrastBackground = meta.story({ name: '明暗交错画面', args: { background: 'contrast' } })

Default.test('进入播放器时鼠标已在进度条上，无需移动即可在鼠标位置显示对应预览', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const bar = canvasElement.querySelector<HTMLElement>('[data-app-player-progress-track]')!
  const thumbnail = canvasElement.querySelector<HTMLElement>('[data-app-player-thumbnail]')!
  const bounds = bar.getBoundingClientRect()
  const pointer = { clientX: bounds.left + bounds.width / 2, clientY: bounds.top + bounds.height / 2 }

  try {
    await fireEvent.mouseEnter(bar, pointer)
    await waitFor(() => expect(thumbnail).toBeVisible())
    await Promise.all(thumbnail.getAnimations().map(animation => animation.finished))
    await waitFor(() => {
      const preview = thumbnail.getBoundingClientRect()
      expect(preview.left + preview.width / 2).toBeCloseTo(pointer.clientX, 0)
      expect(canvas.getByText('05:00')).toBeVisible()
      expect(thumbnail.querySelector('canvas')).toBeVisible()
    })
    await expect(canvas.getByRole('status', { name: '播放位置' })).toHaveTextContent('90')
  }
  finally {
    await fireEvent.mouseLeave(bar)
  }
})

Default.test('预览出现后进度条上边缘仍可悬停和点击', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const bar = canvasElement.querySelector('[data-app-player-progress-track]')!
  const bounds = bar.getBoundingClientRect()
  await fireEvent.mouseEnter(bar)

  for (const [ratio, time] of [[0.01, '00:00'], [0.5, '05:00'], [0.99, '09:30']] as const) {
    const pointer = { clientX: bounds.left + bounds.width * ratio, clientY: bounds.top + 1 }
    await fireEvent.mouseMove(bar, pointer)
    await waitFor(() => expect(canvas.getByText(time)).toBeVisible())
    const target = canvasElement.ownerDocument.elementFromPoint(pointer.clientX, pointer.clientY)
    await expect(bar.contains(target)).toBe(true)
    await fireEvent.mouseDown(target!, pointer)
    await fireEvent.mouseUp(document, pointer)
    await waitFor(() => expect(canvas.getByRole('status', { name: '播放位置' })).toHaveTextContent(String(Math.floor(600 * ratio / 30) * 30)))
  }

  await fireEvent.mouseLeave(bar)
  await waitFor(() => expect(canvas.getByText('09:30')).not.toBeVisible())
})

Default.test('缩略图以播放器为边界保留间隔，窄屏和尺寸变化后仍完整显示', async ({ canvasElement }) => {
  const player = canvasElement.querySelector<HTMLElement>('[data-app-player]')!
  const bar = canvasElement.querySelector<HTMLElement>('[data-app-player-progress-track]')!
  const thumbnail = canvasElement.querySelector<HTMLElement>('[data-app-player-thumbnail]')!
  await fireEvent.mouseEnter(bar)

  for (const width of [640, 240, 800]) {
    player.style.width = `${width}px`
    await waitFor(() => expect(player.getBoundingClientRect().width).toBeCloseTo(width, 0))
    for (const ratio of [0, 0.5, 1]) {
      const bounds = bar.getBoundingClientRect()
      await fireEvent.mouseMove(bar, { clientX: bounds.left + bounds.width * ratio, clientY: bounds.top + 1 })
      await waitFor(() => expect(thumbnail).toBeVisible())
      await Promise.all(thumbnail.getAnimations().map(animation => animation.finished))
      await waitFor(() => {
        const root = player.getBoundingClientRect()
        const preview = thumbnail.getBoundingClientRect()
        expect(preview.left).toBeGreaterThanOrEqual(root.left + 11.5)
        expect(preview.right).toBeLessThanOrEqual(root.right - 11.5)
        if (ratio === 0)
          expect(preview.left - root.left).toBeCloseTo(12, 0)
        else if (ratio === 1)
          expect(root.right - preview.right).toBeCloseTo(12, 0)
        else
          expect(preview.left + preview.width / 2).toBeCloseTo(bounds.left + bounds.width / 2, 0)
      })
    }
  }
})

Default.test('拖拽时间标签按实际宽度跟随鼠标，两端保留播放器边距', async ({ canvasElement }) => {
  const player = canvasElement.querySelector<HTMLElement>('[data-app-player]')!
  const bar = canvasElement.querySelector<HTMLElement>('[data-app-player-progress-track]')!
  const caption = canvasElement.querySelector<HTMLElement>('[data-app-player-preview-caption]')!
  const bounds = bar.getBoundingClientRect()
  await fireEvent.mouseEnter(bar)
  await fireEvent.mouseDown(bar, { clientX: bounds.left + bounds.width / 2, clientY: bounds.top + 1 })
  try {
    await waitFor(() => expect(caption).toBeVisible())
    for (const width of [640, 240, 800]) {
      player.style.width = `${width}px`
      await waitFor(() => expect(player.getBoundingClientRect().width).toBeCloseTo(width, 0))
      for (const ratio of [0, 0.5, 1]) {
        const track = bar.getBoundingClientRect()
        await fireEvent.mouseMove(document, { clientX: track.left + track.width * ratio, clientY: track.top + 1 })
        await waitFor(() => {
          const root = player.getBoundingClientRect()
          const label = caption.getBoundingClientRect()
          expect(label.left).toBeGreaterThanOrEqual(root.left + 11.5)
          expect(label.right).toBeLessThanOrEqual(root.right - 11.5)
          if (ratio === 0)
            expect(label.left - root.left).toBeCloseTo(12, 0)
          else if (ratio === 1)
            expect(root.right - label.right).toBeCloseTo(12, 0)
          else
            expect(label.left + label.width / 2).toBeCloseTo(track.left + track.width / 2, 0)
        })
      }
    }
    await fireEvent.mouseLeave(bar)
    const label = caption.getBoundingClientRect()
    await fireEvent.mouseUp(document, { clientX: bar.getBoundingClientRect().right })
    const closing = caption.getBoundingClientRect()
    await expect(closing.left + closing.width / 2).toBeCloseTo(label.left + label.width / 2, 0)
    await waitFor(() => expect(caption).not.toBeVisible())
  }
  finally {
    await fireEvent.mouseUp(document)
    await fireEvent.mouseLeave(bar)
  }
})

Default.test('滑动时显示对应预览，松开鼠标后跳转，离开后隐藏', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const bar = canvasElement.querySelector('[data-app-player-progress-track]')!
  const bounds = bar.getBoundingClientRect()
  const pointer = { clientX: bounds.left + bounds.width / 2, clientY: bounds.top + bounds.height / 2 }
  await fireEvent.mouseEnter(bar)
  await fireEvent.mouseMove(bar, pointer)
  await waitFor(() => expect(canvas.getByText('05:00')).toBeVisible())
  await fireEvent.mouseDown(bar, pointer)
  await fireEvent.mouseUp(document, pointer)
  await waitFor(() => expect(canvas.getByRole('status', { name: '播放位置' })).toHaveTextContent('300'))
  await fireEvent.mouseLeave(bar)
  await waitFor(() => expect(canvas.getByText('05:00')).not.toBeVisible())
})

Default.test('按住时暂停并只在视频区域显示预览，松开后恢复悬停预览与播放', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const player = canvasElement.querySelector<HTMLElement>('[data-app-player]')!
  const bar = canvasElement.querySelector<HTMLElement>('[data-app-player-progress-track]')!
  const bounds = bar.getBoundingClientRect()
  const pointer = { clientX: bounds.left + bounds.width / 2, clientY: bounds.top + 1 }
  await fireEvent.mouseEnter(bar)
  await fireEvent.mouseMove(bar, pointer)
  await waitFor(() => expect(canvas.getByText('05:00')).toBeVisible())
  await waitFor(() => expect(canvas.queryByRole('img', { name: '拖动预览' })).not.toBeInTheDocument())
  await fireEvent.mouseDown(bar, pointer)
  await expect(canvas.getByRole('status', { name: '媒体状态' })).toHaveTextContent('暂停')
  const image = await canvas.findByRole('img', { name: '拖动预览' })
  await expect(image).toBeVisible()
  await expect(canvasElement.querySelector('[data-app-player-thumbnail] canvas')).not.toBeVisible()
  await waitFor(() => expect(canvas.getByText('05:00')).toBeVisible())
  const preview = canvasElement.querySelector<HTMLElement>('[data-app-player-scrub-preview]')!
  await expect(preview.getBoundingClientRect().toJSON()).toEqual(player.getBoundingClientRect().toJSON())
  await expect(bar.contains(document.elementFromPoint(pointer.clientX, pointer.clientY))).toBe(true)
  await fireEvent.mouseUp(document, pointer)
  await waitFor(() => expect(canvas.getByText('05:00')).toBeVisible())
  await fireEvent.mouseDown(bar, pointer)
  await waitFor(() => expect(canvas.getByRole('img', { name: '拖动预览' })).toBeVisible())
  await fireEvent.mouseLeave(bar)
  await expect(canvasElement.querySelector('[data-app-player-thumbnail] canvas')).not.toBeVisible()
  await waitFor(() => expect(canvas.getByText('05:00')).toBeVisible())
  await expect(canvas.getByRole('img', { name: '拖动预览' })).toBeVisible()
  await fireEvent.mouseUp(document, pointer)
  await waitFor(() => expect(canvas.getByRole('status', { name: '媒体状态' })).toHaveTextContent('播放'))
  await waitFor(() => expect(canvas.queryByRole('img', { name: '拖动预览' })).not.toBeInTheDocument())
  await expect(canvas.getByRole('status', { name: '播放位置' })).toHaveTextContent('300')
})

export const SeekTransition = meta.story({ name: '松手后等待画面交接', args: { deferredSeek: true } })

SeekTransition.test('松手后进度停在实际预览帧，前后跳转与悬停移动都不会先跳回旧位置', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const bar = canvasElement.querySelector<HTMLElement>('[data-app-player-progress-track]')!
  const bounds = bar.getBoundingClientRect()
  const value = canvasElement.querySelector<HTMLElement>('[data-app-player-progress-value]')!
  const progress = () => value.getBoundingClientRect().width / bounds.width
  for (const [ratio, target, caption] of [[0.82, 0.8, '08:00'], [0.22, 0.2, '02:00']] as const) {
    const pointer = { clientX: bounds.left + bounds.width * ratio, clientY: bounds.top + 1 }
    await fireEvent.mouseEnter(bar)
    await fireEvent.mouseDown(bar, pointer)
    await waitFor(() => expect(canvas.getByText(caption)).toBeVisible())
    await fireEvent.mouseUp(document, pointer)
    const finish = await canvas.findByRole('button', { name: '完成跳转' })
    await expect(progress()).toBeCloseTo(target, 2)
    await fireEvent.mouseMove(bar, { clientX: bounds.right - 1, clientY: bounds.top + 1 })
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
    await expect(progress()).toBeCloseTo(target, 2)
    await fireEvent.mouseLeave(bar)
    await expect(progress()).toBeCloseTo(target, 2)
    await fireEvent.click(finish)
    await waitFor(() => expect(canvasElement.querySelector('[data-app-player-scrub-preview]')).not.toBeInTheDocument())
    await expect(progress()).toBeCloseTo(target, 2)
  }
})

SeekTransition.test('跳转等待期间在最后预览帧上叠加加载提示，完成后交回视频', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const bar = canvasElement.querySelector<HTMLElement>('[data-app-player-progress-track]')!
  const bounds = bar.getBoundingClientRect()
  const pointer = { clientX: bounds.left + bounds.width / 2, clientY: bounds.top + 1 }
  await fireEvent.mouseEnter(bar)
  await fireEvent.mouseDown(bar, pointer)
  const image = await canvas.findByRole('img', { name: '拖动预览' })
  await waitFor(() => expect(image).toBeVisible())
  if (!(image instanceof HTMLCanvasElement))
    throw new Error('视频区域预览缺少画布')
  await waitFor(() => expect([...image.getContext('2d')!.getImageData(5, 5, 1, 1).data]).toEqual([22, 78, 99, 255]))
  await fireEvent.mouseUp(document, pointer)
  const finish = await canvas.findByRole('button', { name: '完成跳转' })
  await expect(image).toBeVisible()
  const loading = canvas.getAllByRole('status', { name: '预览加载中' })
  await expect(loading).toHaveLength(1)
  await expect(loading[0]).toBeVisible()
  await expect([...image.getContext('2d')!.getImageData(5, 5, 1, 1).data]).toEqual([22, 78, 99, 255])
  await expect(canvasElement.querySelector('[data-app-player-thumbnail] canvas')).not.toBeVisible()
  await waitFor(() => expect(canvas.getByText('05:00')).toBeVisible())
  await expect(canvas.getByRole('status', { name: '播放位置' })).toHaveTextContent('90')
  await expect(canvasElement.querySelector('[data-app-player-playback]')).not.toBeInTheDocument()
  await fireEvent.click(finish)
  await waitFor(() => expect(canvasElement.querySelector('[data-app-player-scrub-preview]')).not.toBeInTheDocument())
  await expect(canvas.getByRole('status', { name: '播放位置' })).toHaveTextContent('300')
  await expect(canvasElement.querySelector('[data-app-player-playback]')).toHaveAttribute('data-paused', 'false')
  await waitFor(() => expect(canvasElement.querySelector('[data-app-player-thumbnail]')).toBeVisible())
  await fireEvent.mouseLeave(bar)
})

Default.test('预览轻缓浮现，收起保留画面且重新进入能平滑反转', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const bar = canvasElement.querySelector('[data-app-player-progress-track]')!
  const preview = canvasElement.querySelector<HTMLElement>('[data-app-player-thumbnail]')!
  const bounds = bar.getBoundingClientRect()
  const pointer = { clientX: Math.ceil(bounds.left + bounds.width * 0.8), clientY: bounds.top + 1 }
  await fireEvent.mouseEnter(bar)
  await fireEvent.mouseMove(bar, pointer)
  await waitFor(() => expect(canvas.getByText('08:00')).toBeVisible())
  await Promise.all(preview.getAnimations().map(animation => animation.finished))

  if (useReducedMotion().value) {
    await expect(preview.getAnimations()).toHaveLength(0)
    await fireEvent.mouseLeave(bar)
    await expect(preview).not.toBeVisible()
    return
  }

  const image = preview.querySelector('canvas')!
  const context = image.getContext('2d')!
  const pixels = context.getImageData(0, 0, image.width, image.height).data
  const left = preview.parentElement!.getBoundingClientRect().left
  const width = preview.getBoundingClientRect().width
  await fireEvent.mouseLeave(bar)
  await expect(canvas.getByText('08:00')).toBeVisible()
  const closing = preview.getAnimations()[0]!
  await expect(closing).toBeDefined()
  closing.pause()
  closing.currentTime = 0
  await expect(preview.getBoundingClientRect().width / width).toBeCloseTo(0.9, 2)
  closing.currentTime = 90
  await expect(preview.parentElement!.getBoundingClientRect().left).toBe(left)
  await expect(context.getImageData(0, 0, image.width, image.height).data).toEqual(pixels)
  await expect(preview.getBoundingClientRect().width).toBeLessThan(width)
  await expect(preview.getBoundingClientRect().width).toBeGreaterThan(width * 0.9)

  await fireEvent.mouseEnter(bar)
  await fireEvent.mouseMove(bar, pointer)
  await expect(preview.getAnimations()[0]).toBe(closing)
  await closing.finished
  await expect(canvas.getByText('08:00')).toBeVisible()
  await expect(preview.getAnimations()).toHaveLength(0)
  await fireEvent.mouseLeave(bar)
  await waitFor(() => expect(preview).not.toBeVisible())
  await expect(preview.getAnimations()).toHaveLength(0)
})

export const Uncached = meta.story({ name: '未缓存位置的加载反馈', args: { uncached: true, buffering: true } })

Uncached.test('按住时视频区域显示黑幕和唯一三点提示，松开后恢复悬停加载反馈', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const bar = canvasElement.querySelector<HTMLElement>('[data-app-player-progress-track]')!
  const bounds = bar.getBoundingClientRect()
  const pointer = { clientX: bounds.left + bounds.width / 2, clientY: bounds.top + 1 }
  await fireEvent.mouseEnter(bar)
  await fireEvent.mouseDown(bar, pointer)
  await waitFor(() => expect(canvas.getAllByRole('status', { name: '预览加载中' })).toHaveLength(1))
  await expect(canvasElement.querySelector('[data-app-player-thumbnail] canvas')).not.toBeVisible()
  await waitFor(() => expect(canvas.getByText('05:00')).toBeVisible())
  const loading = canvas.getByRole('status', { name: '预览加载中' })
  await expect(loading).toBeVisible()
  await expect(loading.querySelectorAll('span')).toHaveLength(3)
  await expect(canvas.queryByRole('status', { name: '正在缓冲' })).not.toBeInTheDocument()
  const preview = canvasElement.querySelector('[data-app-player-scrub-preview]')!
  await expect(getComputedStyle(preview).backgroundColor).toBe('rgb(0, 0, 0)')
  await expect(preview.querySelector('canvas')).not.toBeVisible()
  await fireEvent.mouseUp(document, pointer)
  await waitFor(() => expect(canvas.getAllByRole('status', { name: '预览加载中' })).toHaveLength(1))
})

export const Unavailable = meta.story({ name: '无法获取缩略图', args: { unavailable: true, buffering: true, background: 'colorful' } })

Unavailable.test('无法获取缩略图时保留视频区域，松开仍跳转并恢复播放', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const bar = canvasElement.querySelector<HTMLElement>('[data-app-player-progress-track]')!
  const bounds = bar.getBoundingClientRect()
  const pointer = { clientX: bounds.left + bounds.width / 2, clientY: bounds.top + 1 }
  await fireEvent.mouseEnter(bar)
  await fireEvent.mouseDown(bar, pointer)
  await expect(canvas.getByRole('status', { name: '媒体状态' })).toHaveTextContent('暂停')
  await waitFor(() => expect(canvas.queryAllByRole('status', { name: '预览加载中' })).toHaveLength(0))
  await expect(canvasElement.querySelector('[data-app-player-scrub-preview]')).not.toBeInTheDocument()
  await expect(canvas.getByRole('status', { name: '正在缓冲' })).toBeVisible()
  await fireEvent.mouseUp(document, pointer)
  await waitFor(() => expect(canvas.getByRole('status', { name: '媒体状态' })).toHaveTextContent('播放'))
  await expect(canvas.getByRole('status', { name: '播放位置' })).toHaveTextContent('300')
})

Uncached.test('未缓存时连续滑动保留加载反馈，离开进度条后关闭', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const bar = canvasElement.querySelector('[data-app-player-progress-track]')!
  const bounds = bar.getBoundingClientRect()
  await fireEvent.mouseEnter(bar)
  await fireEvent.mouseMove(bar, { clientX: bounds.left + bounds.width * 0.1, clientY: bounds.top + bounds.height / 2 })
  const loading = await canvas.findByRole('status', { name: '预览加载中' })
  await waitFor(() => expect(loading).toBeVisible())
  await expect(loading.querySelectorAll('span')).toHaveLength(3)
  await expect(canvasElement.querySelector('[data-app-player-thumbnail] canvas')).not.toBeVisible()

  for (const [ratio, time] of [[0.2, '02:00'], [0.5, '05:00'], [0.8, '08:00']] as const) {
    await waitFor(async () => {
      await fireEvent.mouseMove(bar, { clientX: Math.ceil(bounds.left + bounds.width * ratio), clientY: bounds.top + bounds.height / 2 })
      await expect(canvas.getByText(time)).toBeVisible()
    })
    await expect(loading).toBeVisible()
  }
  await fireEvent.mouseLeave(bar)
  await waitFor(() => expect(canvas.queryByRole('status', { name: '预览加载中' })).not.toBeInTheDocument())
})

Uncached.test('减少动画时三个点保留明暗反馈，恢复标准模式后继续跳动', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const bar = canvasElement.querySelector('[data-app-player-progress-track]')!
  const bounds = bar.getBoundingClientRect()
  try {
    setMotionPreference('reduce')
    await fireEvent.mouseEnter(bar)
    await fireEvent.mouseMove(bar, { clientX: bounds.left + bounds.width / 2, clientY: bounds.top + bounds.height / 2 })
    const loading = await canvas.findByRole('status', { name: '预览加载中' })
    const dots = [...loading.querySelectorAll('span')]
    await expect(dots).toHaveLength(3)
    for (const dot of dots) {
      await waitFor(() => expect(dot.getAnimations().some(animation => animation.playState === 'running')).toBe(true))
      const feedback = dot.getAnimations()[0]!
      if (!(feedback.effect instanceof KeyframeEffect))
        throw new Error('加载反馈缺少可见动画关键帧')
      const keyframes = feedback.effect.getKeyframes()
      await expect(keyframes.some(frame => frame.opacity !== undefined)).toBe(true)
      await expect(keyframes.every(frame => frame.transform === undefined || frame.transform === 'none')).toBe(true)
    }

    setMotionPreference('standard')
    for (const dot of dots) {
      await waitFor(() => {
        const feedback = dot.getAnimations()[0]!
        if (!(feedback?.effect instanceof KeyframeEffect))
          throw new Error('加载反馈缺少可见动画关键帧')
        expect(feedback.effect.getKeyframes().some(frame => frame.transform !== undefined && frame.transform !== 'none')).toBe(true)
      })
    }
    await fireEvent.mouseLeave(bar)
    await waitFor(() => expect(canvas.queryByRole('status', { name: '预览加载中' })).not.toBeInTheDocument())
    await waitFor(() => expect(dots.every(dot => dot.getAnimations().length === 0)).toBe(true))
  }
  finally {
    await fireEvent.mouseLeave(bar)
    setMotionPreference('system')
  }
})

export const SubtitleCaption = meta.story({
  name: '时间框内的长字幕',
  args: { subtitle: '这是一段用于预览的长字幕，时间与字幕使用相同字号，超出缩略图卡片宽度后显示省略号。\nThis second line stays on the same preview line.' },
})

SubtitleCaption.test('字幕与时间同框同字号，窄屏和长文本保持单行省略', async ({ canvasElement, args }) => {
  const canvas = within(canvasElement)
  const player = canvasElement.querySelector<HTMLElement>('[data-app-player]')!
  const bar = canvasElement.querySelector<HTMLElement>('[data-app-player-progress-track]')!
  const preview = canvasElement.querySelector<HTMLElement>('[data-app-player-thumbnail]')!
  const caption = canvasElement.querySelector<HTMLElement>('[data-app-player-preview-caption]')!
  await fireEvent.mouseEnter(bar)
  for (const width of [640, 240]) {
    player.style.width = `${width}px`
    await waitFor(() => expect(player.getBoundingClientRect().width).toBeCloseTo(width, 0))
    const bounds = bar.getBoundingClientRect()
    // 悬停 5:15 时命中 5:00 的缓存画面，字幕使用画面对应的时间。
    await fireEvent.mouseMove(bar, { clientX: bounds.left + bounds.width * 0.525, clientY: bounds.top + 1 })
    const text = await canvas.findByText(args.subtitle.replace(/\s+/g, ' '))
    const time = await canvas.findByText('05:00')
    await waitFor(() => expect(text).toBeVisible())
    await Promise.all(preview.getAnimations().map(animation => animation.finished))
    await waitFor(() => {
      expect(caption.getBoundingClientRect().width).toBeLessThanOrEqual(preview.querySelector('canvas')!.parentElement!.getBoundingClientRect().width)
      expect(time.getBoundingClientRect().top).toBeCloseTo(text.getBoundingClientRect().top, 0)
      expect(getComputedStyle(text).fontSize).toBe(getComputedStyle(time).fontSize)
      expect(text.scrollWidth).toBeGreaterThan(text.clientWidth)
      expect(getComputedStyle(text).textOverflow).toBe('ellipsis')
      expect(getComputedStyle(text).whiteSpace).toBe('nowrap')
      expect(time.scrollWidth).toBe(time.clientWidth)
    })
    await fireEvent.mouseDown(bar, { clientX: bounds.left + bounds.width * 0.525, clientY: bounds.top + 1 })
    await expect(await canvas.findByRole('img', { name: '拖动预览' })).toBeVisible()
    await expect(preview.querySelector('canvas')).not.toBeVisible()
    await expect(time).toBeVisible()
    await expect(text).toBeVisible()
    await expect(text.scrollWidth).toBeGreaterThan(text.clientWidth)
    await expect(time.scrollWidth).toBe(time.clientWidth)
    await waitFor(() => {
      expect(caption.getBoundingClientRect().left).toBeGreaterThanOrEqual(player.getBoundingClientRect().left + 11.5)
      expect(caption.getBoundingClientRect().right).toBeLessThanOrEqual(player.getBoundingClientRect().right - 11.5)
    })
    const longWidth = caption.getBoundingClientRect().width
    await fireEvent.mouseMove(document, { clientX: bounds.left + bounds.width * 0.625, clientY: bounds.top + 1 })
    await waitFor(() => expect(canvas.queryByText(args.subtitle.replace(/\s+/g, ' '))).not.toBeInTheDocument())
    await waitFor(() => expect(caption.getBoundingClientRect().width).toBeLessThan(longWidth))
    await fireEvent.mouseMove(document, { clientX: bounds.left + bounds.width * 0.525, clientY: bounds.top + 1 })
    await waitFor(() => expect(canvas.getByText(args.subtitle.replace(/\s+/g, ' '))).toBeVisible())
    await waitFor(() => {
      expect(caption.getBoundingClientRect().left).toBeGreaterThanOrEqual(player.getBoundingClientRect().left + 11.5)
      expect(caption.getBoundingClientRect().right).toBeLessThanOrEqual(player.getBoundingClientRect().right - 11.5)
    })
    await fireEvent.mouseUp(document, { clientX: bounds.left + bounds.width * 0.525, clientY: bounds.top + 1 })
    await waitFor(() => expect(preview.querySelector('canvas')).toBeVisible())
  }
  const bounds = bar.getBoundingClientRect()
  await fireEvent.mouseMove(bar, { clientX: bounds.left + bounds.width * 0.625, clientY: bounds.top + 1 })
  await waitFor(() => expect(canvas.queryByText(args.subtitle.replace(/\s+/g, ' '))).not.toBeInTheDocument())
  await expect(await canvas.findByText('06:00')).toBeVisible()
})
