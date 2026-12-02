import type { LightboxInstance } from '@115master/ui'
import type { CDPSession } from '@vitest/browser-playwright'
import { Button, openLightbox, useReducedMotion } from '@115master/ui'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { h, onBeforeUnmount, render } from 'vue'
import preview from '../../../.storybook/preview'
import originalFixture from './__tests__/fixtures/original.svg?no-inline'

const meta = preview.meta({
  title: 'UI/Lightbox',
  tags: ['test'],
})

const picture = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="480" height="320"><rect width="480" height="320" fill="#214d64"/><circle cx="240" cy="160" r="80" fill="#efcf90"/></svg>')}`
const originalPicture = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="1440" height="960" viewBox="0 0 480 320"><rect width="480" height="320" fill="#214d64"/><circle cx="240" cy="160" r="80" fill="#efcf90"/><circle cx="240" cy="160" r="75" fill="none" stroke="#214d64"/></svg>')}`
const largeOriginalPicture = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="2880" height="1920" viewBox="0 0 480 320"><rect width="480" height="320" fill="#214d64"/><circle cx="240" cy="160" r="80" fill="#efcf90"/><circle cx="240" cy="160" r="75" fill="none" stroke="#214d64"/></svg>')}`

interface MouseDragStep {
  dx: number
  dy: number
  dt: number
  buttons?: 0 | 1
}

async function dispatchMouseDrag(
  session: CDPSession,
  viewer: LightboxInstance,
  steps: readonly MouseDragStep[],
  releaseDt: number,
  onBeforeRelease?: () => void | Promise<void>,
) {
  const bounds = viewer.element.getBoundingClientRect()
  const frame = window.frameElement?.getBoundingClientRect()
  const scale = frame ? frame.width / window.innerWidth : 1
  const x = (frame?.x ?? 0) + (bounds.x + bounds.width / 2) * scale
  const y = (frame?.y ?? 0) + (bounds.y + bounds.height / 2) * scale
  const startTime = Date.now() / 1000
  await session.send('Input.dispatchMouseEvent', {
    type: 'mousePressed',
    x,
    y,
    button: 'left',
    buttons: 1,
    clickCount: 1,
    timestamp: startTime,
  })
  let last = { dx: 0, dy: 0 }
  for (const step of steps) {
    last = step
    await session.send('Input.dispatchMouseEvent', {
      type: 'mouseMoved',
      x: x + step.dx * scale,
      y: y + step.dy * scale,
      buttons: step.buttons ?? 1,
      timestamp: startTime + step.dt,
    })
  }
  await onBeforeRelease?.()
  await session.send('Input.dispatchMouseEvent', {
    type: 'mouseReleased',
    x: x + last.dx * scale,
    y: y + last.dy * scale,
    button: 'left',
    clickCount: 1,
    timestamp: startTime + releaseDt,
  })
}

export const MixedContent = meta.story({
  name: '图片与自定义内容',
  render: () => ({
    components: { Button },
    setup() {
      let viewer: LightboxInstance | undefined
      function open() {
        viewer = openLightbox([
          { kind: 'image', src: picture, originalSrc: originalPicture, alt: '圆形图案' },
          {
            kind: 'custom',
            render(container) {
              render(h('div', { class: 'flex flex-col gap-2 rounded-box bg-base-100 p-6 text-base-content' }, [
                h('label', { for: 'lightbox-note' }, '图片备注'),
                h('input', { id: 'lightbox-note', class: 'input', placeholder: '填写备注' }),
                h(Button, { onClick: () => viewer?.goTo(0) }, () => '返回图片'),
              ]), container)
              return () => render(null, container)
            },
          },
        ])
      }
      onBeforeUnmount(() => viewer?.destroy())
      return { open }
    },
    template: '<Button @click="open">打开图库</Button>',
  }),
})

MixedContent.test('切换内容时表单接收按键，关闭后恢复焦点', async ({ canvasElement }) => {
  const trigger = within(canvasElement).getByRole('button', { name: '打开图库' })
  await userEvent.click(trigger)
  const body = within(canvasElement.ownerDocument.body)
  const modal = within(await body.findByRole('dialog'))
  await waitFor(() => expect(modal.getByRole('img', { name: '圆形图案' })).toBeVisible())
  await userEvent.click(modal.getByRole('button', { name: 'Next' }))
  const input = modal.getByRole('textbox', { name: '图片备注' })
  await userEvent.type(input, '示例{ArrowLeft}')
  await expect(input).toHaveFocus()
  await userEvent.click(modal.getByRole('button', { name: '返回图片' }))
  await waitFor(() => expect(modal.getByRole('img', { name: '圆形图案' })).toBeVisible())
  await userEvent.keyboard('{ArrowRight}')
  await expect(modal.getByRole('textbox', { name: '图片备注' })).toHaveValue('')
  await userEvent.keyboard('{Escape}')
  await waitFor(() => expect(body.queryByRole('dialog')).toBeNull())
  await expect(trigger).toHaveFocus()
})

MixedContent.test('从单张图片新增相邻图片时同步显示缩略图', async ({ canvasElement }) => {
  const trigger = within(canvasElement).getByRole('button', { name: '打开图库' })
  const slide = { kind: 'image', src: picture, thumbnail: picture } as const
  const viewer = openLightbox([slide], { trigger, thumbnails: true, transition: 'none' })
  try {
    viewer.insert(1, [slide])
    await expect(viewer.getThumbnail(1)).toHaveAttribute('src', picture)
    await userEvent.click(within(viewer.element).getByRole('button', { name: 'Slide to #2' }))
    await expect(viewer.index).toBe(1)
  }
  finally {
    viewer.destroy()
  }
})

MixedContent.test('缩略图栏的 Shift 滚轮移动列表，普通滚轮翻页', async () => {
  const slide = { kind: 'image', src: picture, thumbnail: picture } as const
  const viewer = openLightbox(Array.from({ length: 24 }, () => slide), {
    startIndex: 8,
    thumbnails: true,
    transition: 'none',
  })
  try {
    const thumb = within(viewer.element).getByRole('button', { name: 'Slide to #9' })
    const start = thumb.getBoundingClientRect().x
    const wheel = (deltaX: number, deltaY: number, shiftKey = false) => {
      thumb.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaX, deltaY, shiftKey }))
    }
    wheel(0, 120, true)
    await expect(viewer.index).toBe(8)
    await waitFor(() => expect(thumb.getBoundingClientRect().x).toBeLessThan(start - 60))
    const afterScroll = thumb.getBoundingClientRect().x
    wheel(-60, 0, true)
    await waitFor(() => expect(thumb.getBoundingClientRect().x).toBeGreaterThan(afterScroll + 30))
    await expect(viewer.index).toBe(8)

    wheel(0, 120)
    await expect(viewer.index).toBe(9)
    wheel(0, 120)
    await expect(viewer.index).toBe(9)
  }
  finally {
    viewer.destroy()
  }
})

MixedContent.test('预览解码失败后可在原位加载原图', async ({ canvasElement }) => {
  const trigger = within(canvasElement).getByRole('button', { name: '打开图库' })
  const original = URL.createObjectURL(await (await fetch(picture)).blob())
  const viewer = openLightbox([{ kind: 'image', src: 'data:image/svg+xml,broken', alt: '原图' }], { trigger, transition: 'none' })
  try {
    const image = viewer.image
    if (!image)
      throw new Error('Lightbox image is missing')
    const { signal } = new AbortController()
    await expect(image.whenReady(signal)).rejects.toThrow('图片无法显示')
    await expect(image.setPendingImage(original)).toBe(true)
    await image.whenReady(signal)
    await expect(within(viewer.element).getByRole('img', { name: '原图' })).toBeVisible()
    await expect(image.element.currentSrc).toBe(original)
  }
  finally {
    viewer.destroy()
    URL.revokeObjectURL(original)
  }
})

MixedContent.test('关闭预载时只为当前页请求原图，前插保留请求，切图与关闭取消请求', async () => {
  const requested: AbortSignal[] = []
  const statuses: string[] = []
  let resolveOriginal!: (src: string) => void
  const pending = new Promise<string>((resolve) => {
    resolveOriginal = resolve
  })
  const slide = {
    kind: 'image' as const,
    src: picture,
    originalSrc(signal: AbortSignal) {
      requested.push(signal)
      return pending
    },
  }
  const viewer = openLightbox([slide, { kind: 'image', src: picture }], {
    transition: 'none',
    preloadOriginals: false,
    onOriginalChange: (_, state) => statuses.push(state.status),
  })
  try {
    await waitFor(() => expect(requested).toHaveLength(1))
    viewer.insert(0, [slide])
    await expect(viewer.index).toBe(1)
    await expect(requested[0]?.aborted).toBe(false)
    viewer.goTo(2)
    await expect(requested[0]?.aborted).toBe(true)
    resolveOriginal(originalPicture)
    await viewer.image?.whenReady(new AbortController().signal)
    await expect(viewer.image?.element.currentSrc).toBe(picture)
    await expect(requested).toHaveLength(1)
    await expect(statuses).toEqual(['loading'])
    viewer.goTo(0)
    await waitFor(() => expect(requested).toHaveLength(2))
    viewer.close()
    await expect(requested[1]?.aborted).toBe(true)
  }
  finally {
    viewer.destroy()
  }
})

MixedContent.test('切图前下载相邻原图 URL，选中后显示已下载的图片', async () => {
  const url = new URL(originalFixture, document.baseURI)
  url.searchParams.set('test', crypto.randomUUID())
  const viewer = openLightbox([
    { kind: 'image', src: picture },
    { kind: 'image', src: picture, originalSrc: url.href },
  ], { transition: 'none' })
  try {
    await waitFor(() => expect(performance.getEntriesByName(url.href, 'resource')).toHaveLength(1))
    await expect(viewer.index).toBe(0)
    viewer.goTo(1)
    await waitFor(() => expect(viewer.image?.element.currentSrc).toBe(url.href))
    await expect(viewer.image?.element.naturalWidth).toBe(640)
  }
  finally {
    viewer.destroy()
  }
})

MixedContent.test('插入相邻原图后即预载，循环翻页复用在途请求', async () => {
  let finish!: (src: string) => void
  const pending = new Promise<string>((resolve) => {
    finish = resolve
  })
  const requests: AbortSignal[] = []
  const states: string[] = []
  const viewer = openLightbox([{ kind: 'image', src: picture }], {
    transition: 'none',
    onOriginalChange: (api, state) => states.push(`${api.index} ${state.status}`),
  })
  try {
    viewer.insert(1, [{
      kind: 'image',
      src: picture,
      originalSrc(signal) {
        requests.push(signal)
        return pending
      },
    }])
    await waitFor(() => expect(requests).toHaveLength(1))
    await expect(states).toEqual([])
    viewer.goTo(-1)
    await waitFor(() => expect(states).toEqual(['1 loading']))
    await expect(requests[0]?.aborted).toBe(false)
    finish(originalPicture)
    await waitFor(() => expect(states).toEqual(['1 loading', '1 ready']))
    await expect(viewer.image?.element.currentSrc).toBe(originalPicture)
    await expect(requests).toHaveLength(1)
    viewer.close()
    await expect(requests[0]?.aborted).toBe(true)
  }
  finally {
    viewer.destroy()
  }
})

MixedContent.test('邻图预载失败时保持当前图，选中后重新获取原图', async () => {
  let attempts = 0
  const states: string[] = []
  const viewer = openLightbox([
    { kind: 'image', src: picture },
    {
      kind: 'image',
      src: picture,
      originalSrc() {
        attempts++
        if (attempts === 1)
          throw new Error('原图暂不可用')
        return originalPicture
      },
    },
  ], { transition: 'none', onOriginalChange: (_, state) => states.push(state.status) })
  try {
    await waitFor(() => expect(attempts).toBe(1))
    await expect(states).toEqual([])
    viewer.goTo(1)
    await waitFor(() => expect(states).toEqual(['loading', 'ready']))
    await expect(attempts).toBe(2)
    await expect(viewer.image?.element.currentSrc).toBe(originalPicture)
  }
  finally {
    viewer.destroy()
  }
})

MixedContent.test('跳过多张图与关闭时取消窗口外的原图预载', async () => {
  const requests = new Map<number, AbortSignal>()
  let finish!: (src: string) => void
  const pending = new Promise<string>((resolve) => {
    finish = resolve
  })
  const preview = { kind: 'image' as const, src: picture }
  function neighbor(index: number) {
    return {
      ...preview,
      originalSrc(signal: AbortSignal) {
        requests.set(index, signal)
        return pending
      },
    }
  }
  const states: string[] = []
  const viewer = openLightbox([preview, neighbor(1), neighbor(2), preview], {
    loop: false,
    transition: 'none',
    onOriginalChange: (_, state) => states.push(state.status),
  })
  try {
    await waitFor(() => expect([...requests.keys()]).toEqual([1]))
    viewer.goTo(3)
    await waitFor(() => expect(requests.has(2)).toBe(true))
    await expect(requests.get(1)?.aborted).toBe(true)
    await expect(requests.get(2)?.aborted).toBe(false)
    viewer.destroy()
    await expect(requests.get(2)?.aborted).toBe(true)
    finish(originalPicture)
    await pending
    await expect(states).toEqual([])
  }
  finally {
    viewer.destroy()
  }
})

MixedContent.test('公开原图地址可在预览解码失败时接替主图', async () => {
  const states: string[] = []
  const viewer = openLightbox([{ kind: 'image', src: 'data:image/svg+xml,broken', originalSrc: originalPicture }], {
    transition: 'none',
    onOriginalChange: (_, state) => states.push(state.status),
  })
  try {
    await waitFor(() => expect(states).toEqual(['loading', 'ready']))
    await expect(viewer.image?.element.currentSrc).toBe(originalPicture)
    await expect(viewer.image?.element.naturalWidth).toBe(1440)
  }
  finally {
    viewer.destroy()
  }
})

MixedContent.test('取消、跳过或取原图失败时都保留预览', async () => {
  const reason = new Error('原图不可用')
  const statuses: string[] = []
  let reported: unknown
  let request: AbortSignal | undefined
  const viewer = openLightbox([
    { kind: 'image', src: picture, originalSrc: signal => new Promise<string>((_, reject) => {
      request = signal
      signal.addEventListener('abort', () => reject(signal.reason), { once: true })
    }) },
    { kind: 'image', src: picture, originalSrc: () => undefined },
    { kind: 'image', src: picture, originalSrc: () => Promise.reject(reason) },
  ], {
    transition: 'none',
    onOriginalChange(_, state) {
      statuses.push(state.status)
      if (state.status === 'error')
        reported = state.error
    },
  })
  try {
    viewer.element.style.width = '300px'
    viewer.element.style.height = '240px'
    const image = viewer.image!.element
    await waitFor(() => expect(request).toBeDefined())
    await waitFor(() => expect(image.getBoundingClientRect().width).toBeCloseTo(300, 1))
    const fit = image.getBoundingClientRect()
    image.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: fit.x + fit.width / 2, clientY: fit.y + fit.height / 2 }))
    viewer.cancelOriginal()
    await expect(request?.aborted).toBe(true)
    await waitFor(() => expect(image.getBoundingClientRect().width).toBeCloseTo(600, 1))
    viewer.goTo(1)
    await waitFor(() => expect(statuses).toEqual(['loading', 'preview', 'loading', 'preview']))
    viewer.goTo(2)
    await waitFor(() => expect(reported).toBe(reason))
    await viewer.image?.whenReady(new AbortController().signal)
    await expect(viewer.image?.element.currentSrc).toBe(picture)
  }
  finally {
    viewer.destroy()
  }
})

MixedContent.test('连续缩放从当前显示的尺寸继续', async () => {
  const viewer = openLightbox([{ kind: 'image', src: picture }], { transition: 'none' })
  try {
    const image = viewer.image
    if (!image)
      throw new Error('Lightbox image is missing')
    await image.whenReady(new AbortController().signal)
    const rect = image.element.getBoundingClientRect()
    const pointer = { bubbles: true, clientX: rect.x + rect.width / 2, clientY: rect.y + rect.height / 2 }
    image.element.dispatchEvent(new WheelEvent('wheel', { ...pointer, deltaY: -120 }))
    const painted = image.element.getBoundingClientRect().width
    image.element.dispatchEvent(new MouseEvent('click', pointer))
    if (useReducedMotion().value)
      await expect(painted).toBeGreaterThan(rect.width)
    else
      await expect(image.element.getBoundingClientRect().width).toBeCloseTo(painted, 1)
    await waitFor(() => expect(image.element.getBoundingClientRect().width).toBeCloseTo(rect.width, 1))
  }
  finally {
    viewer.destroy()
  }
})

MixedContent.test('触控板横滚带有纵向偏移时仍翻页，惯性只翻一张', async () => {
  const slide = { kind: 'image' as const, src: picture }
  const changes: number[] = []
  const viewer = openLightbox([slide, slide, slide], {
    transition: 'none',
    onChange: api => changes.push(api.index),
  })
  try {
    await viewer.image!.whenReady(new AbortController().signal)
    const firstDelta = new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaX: 1, deltaY: -8 })
    viewer.image!.element.dispatchEvent(firstDelta)
    await expect(firstDelta.defaultPrevented).toBe(true)
    viewer.image!.element.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaX: 20 }))
    viewer.image!.element.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: -20 }))
    for (const deltaX of [4, 18, 32, 40, 36, 30, 22, 16, 8, 4, 1])
      viewer.image!.element.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaX }))
    await expect(changes).toEqual([1])
  }
  finally {
    viewer.destroy()
  }
})

MixedContent.test('预览图放大再缩回后，原图就绪仍可横滑翻页', async () => {
  let release!: (src: string) => void
  const original = new Promise<string>((resolve) => {
    release = resolve
  })
  let originalReady = false
  const viewer = openLightbox([
    { kind: 'image', src: picture, originalSrc: () => original },
    { kind: 'image', src: picture },
  ], {
    transition: 'none',
    onOriginalChange: (_, state) => { originalReady = state.status === 'ready' },
  })
  try {
    const current = viewer.image!
    viewer.element.style.width = '300px'
    viewer.element.style.height = '240px'
    await current.whenReady(new AbortController().signal)
    const image = current.element
    const fit = image.getBoundingClientRect()
    const anchor = { bubbles: true, clientX: fit.x + fit.width / 2, clientY: fit.y + fit.height / 2 }
    image.dispatchEvent(new MouseEvent('click', anchor))
    await waitFor(() => expect(image.getBoundingClientRect().width).toBeCloseTo(600, 1))
    image.dispatchEvent(new MouseEvent('click', anchor))
    await waitFor(() => expect(image.getBoundingClientRect().width).toBeCloseTo(300, 1))
    image.dispatchEvent(new WheelEvent('wheel', { ...anchor, cancelable: true, deltaX: 24 }))
    release(originalPicture)
    await waitFor(() => expect(originalReady).toBe(true))

    image.dispatchEvent(new WheelEvent('wheel', { ...anchor, cancelable: true, deltaX: 72 }))
    await expect(viewer.index).toBe(1)
  }
  finally {
    viewer.destroy()
  }
})

MixedContent.test('原图返回时鼠标已经按住，随后拖动仍可翻页', async () => {
  let release!: (src: string) => void
  const original = new Promise<string>((resolve) => {
    release = resolve
  })
  let originalReady = false
  const viewer = openLightbox([
    { kind: 'image', src: picture, originalSrc: () => original },
    { kind: 'image', src: picture },
  ], {
    transition: 'none',
    onOriginalChange: (_, state) => { originalReady = state.status === 'ready' },
  })
  try {
    viewer.element.style.width = '300px'
    viewer.element.style.height = '240px'
    const image = viewer.image!.element
    await waitFor(() => expect(image.getBoundingClientRect().width).toBeCloseTo(300, 1))
    const fit = image.getBoundingClientRect()
    const clientX = fit.x + fit.width / 2
    const anchor = { bubbles: true, cancelable: true, clientX, clientY: fit.y + fit.height / 2 }
    const pointer = { ...anchor, pointerId: 42, pointerType: 'mouse' }
    image.dispatchEvent(new PointerEvent('pointerdown', { ...pointer, buttons: 1 }))
    release(originalPicture)
    await waitFor(() => expect(originalReady).toBe(true))
    await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
    await expect(image.getBoundingClientRect().width).toBeCloseTo(300, 1)

    image.dispatchEvent(new PointerEvent('pointermove', { ...pointer, clientX: clientX - 180, buttons: 1 }))
    image.dispatchEvent(new PointerEvent('pointerup', { ...pointer, clientX: clientX - 180 }))
    await expect(viewer.index).toBe(1)
  }
  finally {
    viewer.destroy()
  }
})

MixedContent.test('短拖后停住会回弹，连续短甩翻页时画面位置连续', async () => {
  const { cdp } = await import('vitest/browser')
  const session = cdp() as CDPSession
  const slide = { kind: 'image' as const, src: picture }
  const viewer = openLightbox([slide, slide, slide], { loop: false, transition: 'none' })
  try {
    await viewer.image!.whenReady(new AbortController().signal)
    const bounds = viewer.element.getBoundingClientRect()
    const strokes = [
      { distance: -96, releaseDelay: 0.25, index: 0 },
      { distance: -48, releaseDelay: 0.05, index: 1 },
      { distance: -48, releaseDelay: 0.05, index: 2 },
      { distance: 48, releaseDelay: 0.05, index: 1 },
    ]
    for (const { distance, releaseDelay, index } of strokes) {
      const steps = [1, 2, 3, 4].map(step => ({ dx: distance * step / 4, dy: 0, dt: step * 0.012 }))
      const jumps: number[] = []
      await dispatchMouseDrag(session, viewer, steps, releaseDelay, () => {
        const visible = [...viewer.element.querySelectorAll('.ui-lightbox__slide')].map((element) => {
          return { element, rect: element.getBoundingClientRect() }
        }).filter(({ rect }) => rect.right > bounds.left && rect.left < bounds.right)
        viewer.element.addEventListener('pointerup', () => {
          for (const { element, rect } of visible)
            jumps.push(element.isConnected ? Math.abs(element.getBoundingClientRect().left - rect.left) : Infinity)
        }, { once: true })
      })
      await expect(viewer.index).toBe(index)
      if (!useReducedMotion().value) {
        await expect(jumps.length).toBeGreaterThan(0)
        await expect(Math.max(...jumps)).toBeLessThan(1)
      }
    }
  }
  finally {
    viewer.destroy()
  }
})

MixedContent.test('滚轮等量反向缩放回到原倍率，放大后横滚平移', async () => {
  const slide = { kind: 'image' as const, src: originalPicture }
  const viewer = openLightbox([slide, slide], { transition: 'none' })
  try {
    viewer.element.style.width = '300px'
    viewer.element.style.height = '240px'
    const image = viewer.image!.element
    await waitFor(() => expect(image.getBoundingClientRect().width).toBeCloseTo(300, 1))
    const fit = image.getBoundingClientRect()
    const anchor = { bubbles: true, cancelable: true, clientX: fit.x + fit.width / 2, clientY: fit.y + fit.height / 2 }
    const wheel = (deltaX: number, deltaY: number) => image.dispatchEvent(new WheelEvent('wheel', { ...anchor, deltaX, deltaY }))
    wheel(0, -120)
    await waitFor(() => expect(image.getBoundingClientRect().width).toBeCloseTo(450, 1))
    wheel(0, -120)
    await waitFor(() => expect(image.getBoundingClientRect().width).toBeCloseTo(675, 1))
    wheel(0, 120)
    await waitFor(() => expect(image.getBoundingClientRect().width).toBeCloseTo(450, 1))
    const beforePan = image.getBoundingClientRect()
    wheel(48, 0)
    await expect(image.getBoundingClientRect().x).toBeCloseTo(beforePan.x - 48, 1)
    await expect(image.getBoundingClientRect().width).toBeCloseTo(450, 1)
    await expect(viewer.index).toBe(0)
  }
  finally {
    viewer.destroy()
  }
})

MixedContent.test('方形预览换成横向原图时保持显示框，调整窗口仍可重新贴合', async () => {
  const square = 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" width="120" height="120"/>'
  let release!: (src: string) => void
  const original = new Promise<string>((resolve) => {
    release = resolve
  })
  let displayed = false
  const viewer = openLightbox([{ kind: 'image', src: square, originalSrc: () => original }], {
    transition: 'none',
    onOriginalChange: (_, state) => { displayed = state.status === 'ready' },
  })
  try {
    const image = viewer.image!.element
    viewer.element.style.width = '300px'
    viewer.element.style.height = '240px'
    await waitFor(() => expect(image.getBoundingClientRect().width).toBeCloseTo(120, 1))
    release(originalPicture)
    await waitFor(() => expect(displayed).toBe(true))
    const fitted = image.getBoundingClientRect()
    await expect(image.currentSrc).toBe(originalPicture)
    await expect(fitted.width).toBeCloseTo(120, 1)
    await expect(fitted.height).toBeCloseTo(120, 1)

    image.dispatchEvent(new WheelEvent('wheel', {
      bubbles: true,
      deltaY: -120,
      clientX: fitted.x + fitted.width / 2,
      clientY: fitted.y + fitted.height / 2,
    }))
    await waitFor(() => expect(image.getBoundingClientRect().width).toBeCloseTo(180, 1))
    await expect(image.getBoundingClientRect().height).toBeCloseTo(180, 1)
    viewer.element.style.width = '100px'
    await waitFor(() => expect(image.getBoundingClientRect().width).toBeCloseTo(150, 1))
    await expect(image.getBoundingClientRect().height).toBeCloseTo(150, 1)
  }
  finally {
    viewer.destroy()
  }
})

const smallPreview = 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" width="120" height="80"/>'

MixedContent.test('预览图换成原图前后，滚轮缩放保留倍率和鼠标位置', async () => {
  let release!: (src: string) => void
  const original = new Promise<string>((resolve) => {
    release = resolve
  })
  let displayed = false
  const viewer = openLightbox([{ kind: 'image', src: smallPreview, originalSrc: () => original }], {
    transition: 'none',
    upscaleImagesFrom: 480,
    clickZoom: 3,
    onOriginalChange: (_, state) => { displayed = state.status === 'ready' },
  })
  try {
    const image = viewer.image!.element
    viewer.element.style.width = '200px'
    viewer.element.style.height = '150px'
    await waitFor(() => expect(image.getBoundingClientRect().width).toBeCloseTo(120, 1))
    const fit = image.getBoundingClientRect()
    const anchor = { bubbles: true, clientX: fit.x + fit.width * 0.625, clientY: fit.y + fit.height * 0.55 }
    const wheel = (deltaY: number) => image.dispatchEvent(new WheelEvent('wheel', { ...anchor, deltaY }))
    wheel(-720)
    await waitFor(() => expect(image.getBoundingClientRect().width).toBeCloseTo(1200, 2))
    const zoomed = image.getBoundingClientRect()
    await expect((anchor.clientX - zoomed.x) / zoomed.width).toBeCloseTo(0.625, 2)
    await expect((anchor.clientY - zoomed.y) / zoomed.height).toBeCloseTo(0.55, 2)
    release(originalPicture)
    await waitFor(() => expect(displayed).toBe(true))
    const upgraded = image.getBoundingClientRect()
    await expect(image.currentSrc).toBe(originalPicture)
    await expect(upgraded.width).toBeCloseTo(zoomed.width, 1)
    await expect(upgraded.height).toBeCloseTo(zoomed.height, 1)
    await expect(upgraded.x).toBeCloseTo(zoomed.x, 1)
    await expect(upgraded.y).toBeCloseTo(zoomed.y, 1)

    wheel(120)
    await waitFor(() => expect(image.getBoundingClientRect().width).toBeCloseTo(800, 1))
    const continued = image.getBoundingClientRect()
    await expect((anchor.clientX - continued.x) / continued.width).toBeCloseTo(0.625, 2)
    await expect((anchor.clientY - continued.y) / continued.height).toBeCloseTo(0.55, 2)
  }
  finally {
    viewer.destroy()
  }
})

MixedContent.test('单击立即按设定倍率放大预览图，原图就绪前后的效果一致', async () => {
  let release!: (src: string) => void
  const original = new Promise<string>((resolve) => {
    release = resolve
  })
  let displayed = false
  const viewer = openLightbox([{ kind: 'image', src: smallPreview, originalSrc: () => original }], {
    transition: 'none',
    upscaleImagesFrom: 480,
    clickZoom: 10,
    onOriginalChange: (_, state) => { displayed = state.status === 'ready' },
  })
  try {
    viewer.element.style.width = '200px'
    viewer.element.style.height = '150px'
    const image = viewer.image!.element
    await waitFor(() => expect(image.getBoundingClientRect().width).toBeCloseTo(120, 1))
    const fit = image.getBoundingClientRect()
    const anchor = { bubbles: true, clientX: fit.x + fit.width * 0.625, clientY: fit.y + fit.height / 2 }
    image.dispatchEvent(new MouseEvent('click', anchor))
    await waitFor(() => expect(image.getBoundingClientRect().width).toBeCloseTo(1200, 2))
    const zoomed = image.getBoundingClientRect()
    await expect((anchor.clientX - zoomed.x) / zoomed.width).toBeCloseTo(0.625, 2)
    release(originalPicture)
    await waitFor(() => expect(displayed).toBe(true))
    const upgraded = image.getBoundingClientRect()
    await expect(image.currentSrc).toBe(originalPicture)
    await expect(upgraded.width).toBeCloseTo(zoomed.width, 1)
    await expect(upgraded.x).toBeCloseTo(zoomed.x, 1)
    await expect(upgraded.y).toBeCloseTo(zoomed.y, 1)

    image.dispatchEvent(new MouseEvent('click', anchor))
    await waitFor(() => expect(image.getBoundingClientRect().width).toBeCloseTo(120, 1))
    image.dispatchEvent(new MouseEvent('click', anchor))
    await waitFor(() => expect(image.getBoundingClientRect().width).toBeCloseTo(1200, 2))
    const zoomedOriginal = image.getBoundingClientRect()
    await expect(zoomedOriginal.x).toBeCloseTo(zoomed.x, 1)
    await expect(zoomedOriginal.y).toBeCloseTo(zoomed.y, 1)
  }
  finally {
    viewer.destroy()
  }
})

MixedContent.test('原图就绪后，180px 缓停拖曳可翻页，96px 短拖停住会回弹', async () => {
  const { cdp } = await import('vitest/browser')
  const session = cdp() as CDPSession
  const slide = { kind: 'image' as const, src: picture, originalSrc: originalPicture }
  let originalReady = false
  const viewer = openLightbox([slide, slide], {
    loop: false,
    transition: 'none',
    onOriginalChange: (_, state) => {
      if (state.status === 'ready')
        originalReady = true
    },
  })
  try {
    await waitFor(() => expect(originalReady).toBe(true))
    const shortPausedSteps = Array.from({ length: 8 }, (_, index) => ({
      dx: -96 * (index + 1) / 8,
      dy: 0,
      dt: (index + 1) * 0.03,
    }))
    await dispatchMouseDrag(session, viewer, shortPausedSteps, 0.4)
    await expect(viewer.index).toBe(0)
    await waitFor(() => expect(viewer.element.querySelector<HTMLElement>('.ui-lightbox__track')?.style.translate).toBe(''))

    const easeOutSteps = Array.from({ length: 12 }, (_, index) => {
      const progress = (index + 1) / 12
      const eased = 1 - (1 - progress) ** 3
      return { dx: -180 * eased, dy: 0, dt: (index + 1) * (0.32 / 12) }
    })
    await dispatchMouseDrag(session, viewer, easeOutSteps, 0.42)
    await expect(viewer.index).toBe(1)
  }
  finally {
    viewer.destroy()
  }
})

MixedContent.test('原图就绪后，纵向轻甩和斜向拖拉均可关闭并在拖拽时标记 is-dismiss-dragging', async () => {
  const { cdp } = await import('vitest/browser')
  const session = cdp() as CDPSession
  const slide = { kind: 'image' as const, src: picture, originalSrc: originalPicture }

  let quickReady = false
  let quickClosed = false
  const quickViewer = openLightbox([slide], {
    transition: 'none',
    onOriginalChange: (_, state) => {
      if (state.status === 'ready')
        quickReady = true
    },
    onClose: () => {
      quickClosed = true
    },
  })
  try {
    await waitFor(() => expect(quickReady).toBe(true))
    let markedOnCancel = false
    await dispatchMouseDrag(
      session,
      quickViewer,
      [{ dx: 0, dy: 12, dt: 0.04 }, { dx: 0, dy: 24, dt: 0.12 }],
      0.26,
      () => {
        markedOnCancel = quickViewer.element.classList.contains('is-dismiss-dragging')
      },
    )
    await expect(markedOnCancel).toBe(true)
    await expect(quickClosed).toBe(false)
    await waitFor(() => expect(quickViewer.element.classList.contains('is-dismiss-dragging')).toBe(false))

    let markedOnFlick = false
    await dispatchMouseDrag(
      session,
      quickViewer,
      [{ dx: 1, dy: 12, dt: 0.016 }, { dx: 2, dy: 30, dt: 0.032 }],
      0.064,
      () => {
        markedOnFlick = quickViewer.element.classList.contains('is-dismiss-dragging')
      },
    )
    await expect(markedOnFlick).toBe(true)
    await expect(quickClosed).toBe(true)
    await expect(quickViewer.element.isConnected).toBe(false)
  }
  finally {
    quickViewer.destroy()
  }

  let diagonalReady = false
  let diagonalClosed = false
  const diagonalViewer = openLightbox([slide], {
    transition: 'none',
    onOriginalChange: (_, state) => {
      if (state.status === 'ready')
        diagonalReady = true
    },
    onClose: () => {
      diagonalClosed = true
    },
  })
  try {
    await waitFor(() => expect(diagonalReady).toBe(true))
    let markedOnDiagonal = false
    await dispatchMouseDrag(
      session,
      diagonalViewer,
      [
        { dx: 0, dy: 12, dt: 0.04 },
        { dx: 24, dy: 30, dt: 0.12 },
        { dx: 48, dy: 48, dt: 0.22 },
        { dx: 68, dy: 60, dt: 0.32 },
      ],
      0.46,
      () => {
        markedOnDiagonal = diagonalViewer.element.classList.contains('is-dismiss-dragging')
      },
    )
    await expect(markedOnDiagonal).toBe(true)
    await expect(diagonalClosed).toBe(true)
    await expect(diagonalViewer.element.isConnected).toBe(false)
  }
  finally {
    diagonalViewer.destroy()
  }
})

MixedContent.test('原图就绪后，回弹拖拽不会吞掉下一次点击缩放', async () => {
  const { cdp } = await import('vitest/browser')
  const session = cdp() as CDPSession
  const slide = { kind: 'image' as const, src: picture, originalSrc: largeOriginalPicture }
  let originalReady = false
  const viewer = openLightbox([slide, slide], {
    loop: false,
    transition: 'none',
    onOriginalChange: (_, state) => {
      if (state.status === 'ready')
        originalReady = true
    },
  })
  try {
    await waitFor(() => expect(originalReady).toBe(true))
    const image = viewer.image!.element
    const fitted = image.getBoundingClientRect()
    await dispatchMouseDrag(
      session,
      viewer,
      [
        { dx: -24, dy: 0, dt: 0.03 },
        { dx: -48, dy: 0, dt: 0.06 },
        { dx: -72, dy: 0, dt: 0.09 },
        { dx: -96, dy: 0, dt: 0.12 },
      ],
      0.3,
    )
    await expect(viewer.index).toBe(0)
    await expect(image.getBoundingClientRect().width).toBeCloseTo(fitted.width, 1)

    await dispatchMouseDrag(session, viewer, [], 0.02)
    await waitFor(() => expect(image.getBoundingClientRect().width).toBeGreaterThan(fitted.width + 10))
  }
  finally {
    viewer.destroy()
  }
})

MixedContent.test('鼠标短拖和延迟补发的点击都不会触发放大', async () => {
  const { cdp } = await import('vitest/browser')
  const session = cdp() as CDPSession
  const viewer = openLightbox([{ kind: 'image', src: originalPicture }], { transition: 'none' })
  try {
    viewer.element.style.width = '300px'
    viewer.element.style.height = '240px'
    const image = viewer.image!.element
    await waitFor(() => expect(image.getBoundingClientRect().width).toBeCloseTo(300, 1))
    const afterPaint = () => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
    await dispatchMouseDrag(session, viewer, [{ dx: -4, dy: 0, dt: 0.03 }], 0.06)
    await afterPaint()
    await expect(image.getBoundingClientRect().width).toBeCloseTo(300, 1)

    const rect = image.getBoundingClientRect()
    const clientX = rect.x + rect.width / 2
    const pointer = { bubbles: true, cancelable: true, pointerId: 42, pointerType: 'mouse', clientY: rect.y + rect.height / 2 }
    function releaseShortDrag() {
      image.dispatchEvent(new PointerEvent('pointerdown', { ...pointer, clientX, buttons: 1 }))
      image.dispatchEvent(new PointerEvent('pointermove', { ...pointer, clientX: clientX - 8, buttons: 1 }))
      image.dispatchEvent(new PointerEvent('pointerup', { ...pointer, clientX: clientX - 8 }))
    }
    releaseShortDrag()
    await afterPaint()
    const delayed = new PointerEvent('click', { ...pointer, clientX: clientX - 8, detail: 1 })
    image.dispatchEvent(delayed)
    await expect(delayed.defaultPrevented).toBe(true)

    releaseShortDrag()
    image.dispatchEvent(new PointerEvent('pointerdown', { ...pointer, clientX, buttons: 1 }))
    const previousClick = new PointerEvent('click', { ...pointer, clientX: clientX - 8, detail: 1 })
    image.dispatchEvent(previousClick)
    await expect(previousClick.defaultPrevented).toBe(true)
    image.dispatchEvent(new PointerEvent('pointercancel', { ...pointer, clientX }))

    await dispatchMouseDrag(session, viewer, [], 0.02)
    await waitFor(() => expect(image.getBoundingClientRect().width).toBeCloseTo(1440, 1))
  }
  finally {
    viewer.destroy()
  }
})

MixedContent.test('放大后关闭时图片回到缩略图', async () => {
  if (useReducedMotion().value)
    return
  const thumbnail = new Image(120, 80)
  thumbnail.src = picture
  thumbnail.style.cssText = 'position: fixed; left: 20px; top: 20px;'
  document.body.append(thumbnail)
  const viewer = openLightbox([{ kind: 'image', src: largeOriginalPicture }], { zoomFrom: thumbnail })
  try {
    viewer.element.style.width = '300px'
    viewer.element.style.height = '240px'
    const image = viewer.image?.element
    if (!image)
      throw new Error('Lightbox image is missing')
    await waitFor(() => expect(image.getBoundingClientRect().width).toBeCloseTo(300, 1))
    const fit = image.getBoundingClientRect()
    image.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: fit.x + fit.width / 2, clientY: fit.y + fit.height / 2 }))
    await waitFor(() => expect(image.getBoundingClientRect().width).toBeCloseTo(2880, 1))

    viewer.close()
    const closing = image.getAnimations()[0]
    const endTime = closing?.effect?.getComputedTiming().endTime
    if (!closing || typeof endTime !== 'number')
      throw new Error('Lightbox close animation is missing')
    closing.pause()
    closing.currentTime = endTime - 0.1
    const target = thumbnail.getBoundingClientRect()
    const bounds = image.getBoundingClientRect()
    expect(bounds.x).toBeCloseTo(target.x, 0)
    expect(bounds.y).toBeCloseTo(target.y, 0)
    expect(bounds.width).toBeCloseTo(target.width, 0)
    expect(bounds.height).toBeCloseTo(target.height, 0)
  }
  finally {
    viewer.destroy()
    thumbnail.remove()
  }
})

MixedContent.test('原图就绪后，滚轮微幅放大再等量缩小不会把后续拖拽困在平移态', async () => {
  const { cdp } = await import('vitest/browser')
  const session = cdp() as CDPSession
  const slide = { kind: 'image' as const, src: picture, originalSrc: originalPicture }
  let originalReady = false
  const viewer = openLightbox([slide, slide], {
    loop: false,
    transition: 'none',
    onOriginalChange: (_, state) => {
      if (state.status === 'ready')
        originalReady = true
    },
  })
  try {
    await waitFor(() => expect(originalReady).toBe(true))
    const image = viewer.image!.element
    const fit = image.getBoundingClientRect()
    const anchor = { bubbles: true, cancelable: true, clientX: fit.x + fit.width / 2, clientY: fit.y + fit.height / 2 }
    image.dispatchEvent(new WheelEvent('wheel', { ...anchor, deltaY: -30 }))
    image.dispatchEvent(new WheelEvent('wheel', { ...anchor, deltaY: 30 }))
    await waitFor(() => expect(image.getBoundingClientRect().width).toBeCloseTo(fit.width, 1))

    await dispatchMouseDrag(
      session,
      viewer,
      [
        { dx: -16, dy: 0, dt: 0.012 },
        { dx: -32, dy: 0, dt: 0.024 },
        { dx: -48, dy: 0, dt: 0.036 },
      ],
      0.048,
    )
    await expect(viewer.index).toBe(1)
  }
  finally {
    viewer.destroy()
  }
})

MixedContent.test('轻柔触控板捏合从 1x 起步仍可连续放大，缩回尾段起拖不会锁死偏移', async () => {
  const { cdp } = await import('vitest/browser')
  const session = cdp() as CDPSession
  const slide = { kind: 'image' as const, src: originalPicture }
  const viewer = openLightbox([slide, slide], { loop: false, transition: 'none' })
  try {
    viewer.element.style.width = '300px'
    viewer.element.style.height = '240px'
    const image = viewer.image!.element
    await waitFor(() => expect(image.getBoundingClientRect().width).toBeCloseTo(300, 1))
    const fit = image.getBoundingClientRect()
    const anchor = { bubbles: true, cancelable: true, clientX: fit.x + fit.width / 2, clientY: fit.y + fit.height / 2 }
    for (let step = 0; step < 60; step++)
      image.dispatchEvent(new WheelEvent('wheel', { ...anchor, ctrlKey: true, deltaY: -0.25 }))
    await waitFor(() => expect(image.getBoundingClientRect().width).toBeGreaterThan(fit.width * 1.04))

    const edgeAnchor = { ...anchor, detail: 1, clientX: fit.x + fit.width * 0.85 }
    image.dispatchEvent(new MouseEvent('click', edgeAnchor))
    await waitFor(() => expect(image.getBoundingClientRect().width).toBeGreaterThan(fit.width * 2))
    image.dispatchEvent(new MouseEvent('click', edgeAnchor))
    await waitFor(() => expect(image.getBoundingClientRect().width).toBeLessThanOrEqual(fit.width * 1.01))
    await dispatchMouseDrag(
      session,
      viewer,
      [
        { dx: -20, dy: 0, dt: 0.03 },
        { dx: -40, dy: 0, dt: 0.06 },
      ],
      0.24,
    )
    await waitFor(() => {
      const settled = image.getBoundingClientRect()
      expect(settled.width).toBeCloseTo(fit.width, 1)
      expect(settled.x).toBeCloseTo(fit.x, 1)
    })
  }
  finally {
    viewer.destroy()
  }
})

MixedContent.test('鼠标高速单帧拖入缩略图、工具栏、箭头或视口外，仍可切页和退出且不误触发点击', async () => {
  const { cdp } = await import('vitest/browser')
  const session = cdp() as CDPSession
  const slide = { kind: 'image' as const, src: picture, originalSrc: originalPicture }
  const frame = window.frameElement?.getBoundingClientRect()
  const scale = frame ? frame.width / window.innerWidth : 1
  const toViewport = (clientX: number, clientY: number) => ({
    x: (frame?.x ?? 0) + clientX * scale,
    y: (frame?.y ?? 0) + clientY * scale,
  })
  const whip = async (from: { x: number, y: number }, to: { x: number, y: number }, moveDt = 0.012, releaseDt = 0.02) => {
    const start = toViewport(from.x, from.y)
    const end = toViewport(to.x, to.y)
    const startTime = Date.now() / 1000
    await session.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: start.x, y: start.y, button: 'left', buttons: 1, clickCount: 1, timestamp: startTime })
    await session.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: end.x, y: end.y, buttons: 1, timestamp: startTime + moveDt })
    await session.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: end.x, y: end.y, button: 'left', clickCount: 1, timestamp: startTime + releaseDt })
  }

  let toolbarClicks = 0
  let ready = false
  const viewer = openLightbox([slide, slide, slide], {
    loop: false,
    transition: 'none',
    thumbnails: true,
    toolbarStart: (container) => {
      const button = document.createElement('button')
      button.type = 'button'
      button.className = 'ui-lightbox__button'
      button.setAttribute('aria-label', '标记')
      button.addEventListener('click', () => {
        toolbarClicks += 1
      })
      container.append(button)
    },
    onOriginalChange: (_, state) => {
      if (state.status === 'ready')
        ready = true
    },
  })
  try {
    await waitFor(() => expect(ready).toBe(true))
    const stage = viewer.element.querySelector<HTMLElement>('.ui-lightbox__stage')!
    const stageRect = stage.getBoundingClientRect()
    const nextArrow = viewer.element.querySelector<HTMLButtonElement>('.is-next')!
    const prevArrow = viewer.element.querySelector<HTMLButtonElement>('.is-prev')!
    const nextRect = nextArrow.getBoundingClientRect()
    const prevRect = prevArrow.getBoundingClientRect()

    await whip(
      { x: stageRect.left + stageRect.width * 0.5, y: prevRect.top + prevRect.height / 2 },
      { x: prevRect.left + prevRect.width / 2, y: prevRect.top + prevRect.height / 2 },
    )
    await expect(viewer.index).toBe(1)

    await whip(
      { x: stageRect.left + stageRect.width * 0.5, y: nextRect.top + nextRect.height / 2 },
      { x: nextRect.left + nextRect.width / 2, y: nextRect.top + nextRect.height / 2 },
    )
    await expect(viewer.index).toBe(0)

    await whip(
      { x: stageRect.left + stageRect.width * 0.5, y: stageRect.top + stageRect.height * 0.5 },
      { x: stageRect.left + stageRect.width * 0.5 - 100, y: stageRect.top + stageRect.height * 0.5 },
      0.15,
      0.166,
    )
    await expect(viewer.index).toBe(1)

    viewer.element.style.inset = '48px'
    const insetStage = stage.getBoundingClientRect()
    await whip(
      { x: insetStage.left + 80, y: insetStage.top + insetStage.height * 0.25 },
      { x: 10, y: insetStage.top + insetStage.height * 0.25 },
    )
    await expect(viewer.index).toBe(2)
    viewer.element.style.inset = ''

    const markButton = viewer.element.querySelector<HTMLButtonElement>('button[aria-label="标记"]')!
    const markRect = markButton.getBoundingClientRect()
    const freshStage = stage.getBoundingClientRect()
    await whip(
      { x: markRect.left + markRect.width / 2, y: freshStage.top + 140 },
      { x: markRect.left + markRect.width / 2, y: markRect.top + markRect.height / 2 },
    )
    await expect(viewer.element.isConnected).toBe(false)
    await expect(toolbarClicks).toBe(0)
  }
  finally {
    viewer.destroy()
  }

  let secondClosed = false
  const secondViewer = openLightbox([slide, slide], {
    loop: false,
    transition: 'none',
    thumbnails: true,
    onClose: () => { secondClosed = true },
  })
  try {
    await secondViewer.image!.whenReady(new AbortController().signal)
    const stageRect = secondViewer.element.querySelector<HTMLElement>('.ui-lightbox__stage')!.getBoundingClientRect()
    const thumbRect = secondViewer.element.querySelector<HTMLElement>('.ui-lightbox-thumbnails')!.getBoundingClientRect()
    await whip(
      { x: stageRect.left + stageRect.width * 0.5, y: stageRect.bottom - 40 },
      { x: stageRect.left + stageRect.width * 0.5, y: thumbRect.top + thumbRect.height / 2 },
    )
    await expect(secondClosed).toBe(true)
    await expect(secondViewer.element.isConnected).toBe(false)
  }
  finally {
    secondViewer.destroy()
  }
})

MixedContent.test('鼠标快速甩动前后有轻微偏移也能切页和退出', async () => {
  const { cdp } = await import('vitest/browser')
  const session = cdp() as CDPSession
  const slide = { kind: 'image' as const, src: picture, originalSrc: originalPicture }
  let closed = false
  const viewer = openLightbox([slide, slide], {
    loop: false,
    transition: 'none',
    onClose: () => { closed = true },
  })
  try {
    await viewer.image!.whenReady(new AbortController().signal)
    await dispatchMouseDrag(
      session,
      viewer,
      [
        { dx: 0, dy: 4, dt: 0.005 },
        { dx: -55, dy: 0, dt: 0.016 },
        { dx: -110, dy: 0, dt: 0.032 },
        { dx: -106, dy: 0, dt: 0.04 },
      ],
      0.044,
    )
    await expect(viewer.index).toBe(1)

    await dispatchMouseDrag(
      session,
      viewer,
      [
        { dx: 4, dy: 0, dt: 0.005 },
        { dx: 0, dy: 24, dt: 0.016 },
        { dx: 0, dy: 45, dt: 0.032 },
        { dx: 0, dy: 42, dt: 0.04 },
      ],
      0.044,
    )
    await expect(closed).toBe(true)
    await expect(viewer.element.isConnected).toBe(false)
  }
  finally {
    viewer.destroy()
  }
})

MixedContent.test('鼠标移动先报告松开，随后收到松手事件仍可翻页和退出', async () => {
  const { cdp } = await import('vitest/browser')
  const session = cdp() as CDPSession
  const slide = { kind: 'image' as const, src: picture }
  const viewer = openLightbox([slide, slide], { loop: false, transition: 'none' })
  try {
    await viewer.image!.whenReady(new AbortController().signal)
    await dispatchMouseDrag(session, viewer, [
      { dx: -175, dy: 0, dt: 0.03 },
      { dx: -180, dy: 0, dt: 0.032, buttons: 0 },
    ], 0.035)
    await expect(viewer.index).toBe(1)

    await viewer.image!.whenReady(new AbortController().signal)
    await dispatchMouseDrag(session, viewer, [
      { dx: 0, dy: -60, dt: 0.03 },
      { dx: 0, dy: -65, dt: 0.032, buttons: 0 },
    ], 0.035)
    await expect(viewer.element.isConnected).toBe(false)
  }
  finally {
    viewer.destroy()
  }
})

MixedContent.test('鼠标左键释放事件丢失后，悬停移动不会粘连，补发的点击也不会缩放', async () => {
  const { cdp } = await import('vitest/browser')
  const session = cdp() as CDPSession
  const slide = { kind: 'image' as const, src: picture, originalSrc: originalPicture }
  const viewer = openLightbox([slide, slide], { loop: false, transition: 'none' })
  try {
    const current = viewer.image!
    await current.whenReady(new AbortController().signal)
    const stage = viewer.element.querySelector<HTMLElement>('.ui-lightbox__stage')!
    const stageRect = stage.getBoundingClientRect()
    const pressed = new Promise<number>((resolve) => {
      stage.addEventListener('pointerdown', event => resolve(event.pointerId), { once: true })
    })
    const frame = window.frameElement?.getBoundingClientRect()
    const scale = frame ? frame.width / window.innerWidth : 1
    const startX = (frame?.x ?? 0) + (stageRect.left + stageRect.width * 0.5) * scale
    const startY = (frame?.y ?? 0) + (stageRect.top + stageRect.height * 0.5) * scale
    const startTime = Date.now() / 1000

    await session.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: startX, y: startY, button: 'left', buttons: 1, clickCount: 1, timestamp: startTime })
    await session.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: startX - 40 * scale, y: startY, buttons: 1, timestamp: startTime + 0.016 })
    await expect(viewer.element.querySelector<HTMLElement>('.ui-lightbox__track')?.style.translate).not.toBe('')

    await session.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: startX - 180 * scale, y: startY, buttons: 0, timestamp: startTime + 0.032 })
    await expect(viewer.index).toBe(0)
    await waitFor(() => expect(viewer.element.querySelector<HTMLElement>('.ui-lightbox__track')?.style.translate).toBe(''))
    const click = new PointerEvent('click', { bubbles: true, cancelable: true, pointerId: await pressed, pointerType: 'mouse', detail: 1 })
    current.element.dispatchEvent(click)
    await expect(click.defaultPrevented).toBe(true)
  }
  finally {
    viewer.destroy()
  }
})
