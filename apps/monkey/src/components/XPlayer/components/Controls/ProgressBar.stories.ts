import type { PlayerContext } from '../../hooks/usePlayerProvide'
import type { ThumbnailFrame, ThumbnailRequest } from '../../types'
import { setMotionPreference, useReducedMotion } from '@115master/ui'
import { expect, fireEvent, waitFor, within } from 'storybook/test'
import { onScopeDispose, provide, shallowRef } from 'vue'
import preview from '../../../../../.storybook/preview'
import { PlayerSymbol } from '../../hooks/usePlayerProvide'
import { useProgressBar } from '../../hooks/useProgressBar'
import ProgressBar from './ProgressBar'

const backgrounds = {
  dark: 'bg-black',
  bright: 'bg-white',
  colorful: 'bg-[linear-gradient(110deg,#facc15,#22d3ee,#f43f5e,#4338ca)]',
  contrast: 'bg-[repeating-linear-gradient(110deg,#fff_0px,#fff_20px,#171717_20px,#171717_40px)]',
}

const meta = preview.type<{ args: { uncached: boolean, background: keyof typeof backgrounds } }>().meta({
  title: 'UI/XPlayer/ProgressBar',
  component: ProgressBar,
  tags: ['autodocs', 'test'],
  args: { uncached: false, background: 'dark' },
  parameters: {
    controls: { disable: true },
    docs: { description: { component: '播放进度条：悬停查看预览画面，拖动后跳转到预览位置。缩略图与加载圆环共用画布，仅在预览加载期间持续绘制动画。' } },
  },
  render: args => ({
    components: { ProgressBar },
    setup() {
      const bitmaps = new Map<number, Promise<ImageBitmap>>()
      const seekTime = shallowRef(90)
      const rootRef = shallowRef<HTMLElement | null>(null)
      const onThumbnailRequest: ThumbnailRequest = async ({ time, type }) => {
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
        playerCore: shallowRef({ canplay: true, currentTime: 90, duration: 600, seek: (time: number) => seekTime.value = time }),
        controls: { setDragging: () => {}, setDisabledHideOnMouseLeave: () => {} },
      } as unknown as PlayerContext
      context.progressBar = useProgressBar(context)
      provide(PlayerSymbol, context)
      onScopeDispose(() => {
        for (const bitmap of bitmaps.values())
          void bitmap.then(image => image.close())
      })
      return { args, backgrounds, seekTime, rootRef }
    },
    template: `
      <div ref="rootRef" data-app-player class="flex min-h-96 flex-col justify-end rounded-3xl p-8" :class="backgrounds[args.background]">
        <ProgressBar />
        <output aria-label="播放位置" class="self-start rounded bg-black/70 px-2 text-white">{{ seekTime }}</output>
      </div>
    `,
  }),
})

export const Default = meta.story({ name: '悬停与拖动预览' })

export const BrightBackground = meta.story({ name: '高亮画面', args: { background: 'bright' } })

export const ColorfulBackground = meta.story({ name: '鲜艳画面', args: { background: 'colorful' } })

export const ContrastBackground = meta.story({ name: '明暗交错画面', args: { background: 'contrast' } })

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
    await expect(canvas.getByRole('status', { name: '播放位置' })).toHaveTextContent(String(Math.floor(600 * ratio / 30) * 30))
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
  await expect(canvas.getByRole('status', { name: '播放位置' })).toHaveTextContent('300')
  await fireEvent.mouseLeave(bar)
  await waitFor(() => expect(canvas.getByText('05:00')).not.toBeVisible())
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

export const Uncached = meta.story({ name: '未缓存位置的加载反馈', args: { uncached: true } })

Uncached.test('未缓存时连续滑动保留加载反馈，离开进度条后关闭', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const bar = canvasElement.querySelector('[data-app-player-progress-track]')!
  const bounds = bar.getBoundingClientRect()
  await fireEvent.mouseEnter(bar)
  await fireEvent.mouseMove(bar, { clientX: bounds.left + bounds.width * 0.1, clientY: bounds.top + bounds.height / 2 })
  const loading = await canvas.findByRole('status', { name: '预览加载中' })
  await waitFor(() => expect(loading).toBeVisible())
  const imageCanvas = canvasElement.querySelector('canvas')!
  await expect(loading).toBe(imageCanvas)
  const context = imageCanvas.getContext('2d')!
  const sample = () => context.getImageData(imageCanvas.width / 2 - 18, imageCanvas.height / 2 - 18, 36, 36).data
  let pixels: Uint8ClampedArray
  await waitFor(() => {
    pixels = sample()
    expect(pixels.some(value => value !== 0)).toBe(true)
  })
  if (useReducedMotion().value) {
    await new Promise(requestAnimationFrame)
    await expect(sample()).toEqual(pixels!)
  }
  else {
    await waitFor(() => expect(sample().some((value, index) => value !== pixels[index])).toBe(true))
  }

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

Uncached.test('减少动画保留加载明暗反馈，恢复标准模式后圆环继续旋转', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const bar = canvasElement.querySelector('[data-app-player-progress-track]')!
  const bounds = bar.getBoundingClientRect()
  try {
    setMotionPreference('reduce')
    await fireEvent.mouseEnter(bar)
    await fireEvent.mouseMove(bar, { clientX: bounds.left + bounds.width / 2, clientY: bounds.top + bounds.height / 2 })
    const loading = await canvas.findByRole('status', { name: '预览加载中' })
    await waitFor(() => expect(loading).toBeVisible())
    await waitFor(() => expect(loading.getAnimations().some(animation => animation.playState === 'running')).toBe(true))
    const feedback = loading.getAnimations()[0]!
    if (!(feedback.effect instanceof KeyframeEffect))
      throw new Error('Loading feedback did not expose its visible keyframes')
    const keyframes = feedback.effect.getKeyframes()
    await expect(keyframes.some(frame => frame.opacity !== undefined)).toBe(true)
    await expect(keyframes.every(frame => frame.transform === undefined || frame.transform === 'none')).toBe(true)

    const image = canvasElement.querySelector('canvas')!
    const context = image.getContext('2d')!
    const sample = () => context.getImageData(image.width / 2 - 18, image.height / 2 - 18, 36, 36).data
    await waitFor(() => expect(sample().some(value => value !== 0)).toBe(true))
    const stationary = sample()
    await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
    await expect(sample()).toEqual(stationary)

    setMotionPreference('standard')
    await waitFor(() => expect(loading.getAnimations()).toHaveLength(0))
    const rotating = sample()
    await waitFor(() => expect(sample().some((value, index) => value !== rotating[index])).toBe(true))

    setMotionPreference('reduce')
    await waitFor(() => expect(loading.getAnimations().some(animation => animation.playState === 'running')).toBe(true))
    await fireEvent.mouseLeave(bar)
    await waitFor(() => expect(canvas.queryByRole('status', { name: '预览加载中' })).not.toBeInTheDocument())
    await waitFor(() => expect(loading.getAnimations()).toHaveLength(0))
  }
  finally {
    await fireEvent.mouseLeave(bar)
    setMotionPreference('system')
  }
})
