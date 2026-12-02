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
    await waitFor(() => expect(request).toBeDefined())
    viewer.cancelOriginal()
    await expect(request?.aborted).toBe(true)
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

MixedContent.test('触控板连续横滚只翻一张，惯性经过下一张时也一样', async () => {
  const slide = { kind: 'image' as const, src: picture }
  const changes: number[] = []
  const viewer = openLightbox([slide, slide, slide], {
    transition: 'none',
    onChange: api => changes.push(api.index),
  })
  try {
    await viewer.image!.whenReady(new AbortController().signal)
    const firstDelta = new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaX: 1 })
    viewer.image!.element.dispatchEvent(firstDelta)
    await expect(firstDelta.defaultPrevented).toBe(true)
    for (const deltaX of [4, 18, 32, 40, 36, 30, 22, 16, 8, 4, 1])
      viewer.image!.element.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaX }))
    await expect(changes).toEqual([1])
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
    const frame = window.frameElement?.getBoundingClientRect()
    const scale = frame ? frame.width / window.innerWidth : 1
    const x = (frame?.x ?? 0) + (bounds.x + bounds.width / 2) * scale
    const y = (frame?.y ?? 0) + (bounds.y + bounds.height / 2) * scale
    const strokes = [
      { distance: -96, releaseDelay: 0.25, index: 0 },
      { distance: -48, releaseDelay: 0.05, index: 1 },
      { distance: -48, releaseDelay: 0.05, index: 2 },
      { distance: 48, releaseDelay: 0.05, index: 1 },
    ]
    for (const { distance, releaseDelay, index } of strokes) {
      const endX = x + distance * scale
      const startTime = Date.now() / 1000
      await session.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1, timestamp: startTime })
      for (const step of [1, 2, 3, 4]) {
        await session.send('Input.dispatchMouseEvent', {
          type: 'mouseMoved',
          x: x + distance * scale * step / 4,
          y,
          buttons: 1,
          timestamp: startTime + step * 0.012,
        })
      }
      const visible = [...viewer.element.querySelectorAll('.ui-lightbox__slide')].map((element) => {
        return { element, rect: element.getBoundingClientRect() }
      }).filter(({ rect }) => rect.right > bounds.left && rect.left < bounds.right)
      const jumps: number[] = []
      viewer.element.addEventListener('pointerup', () => {
        for (const { element, rect } of visible)
          jumps.push(element.isConnected ? Math.abs(element.getBoundingClientRect().left - rect.left) : Infinity)
      }, { once: true })
      await session.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: endX, y, button: 'left', clickCount: 1, timestamp: startTime + releaseDelay })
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

MixedContent.test('方形预览升级为横向原图后，缩放和窗口调整都沿用原图比例', async () => {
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
    await expect(fitted.width).toBeCloseTo(300, 1)
    await expect(fitted.height).toBeCloseTo(200, 1)

    image.dispatchEvent(new WheelEvent('wheel', {
      bubbles: true,
      deltaY: -120,
      clientX: fitted.x + fitted.width / 2,
      clientY: fitted.y + fitted.height / 2,
    }))
    await waitFor(() => expect(image.getBoundingClientRect().width).toBeCloseTo(450, 1))
    await expect(image.getBoundingClientRect().height).toBeCloseTo(300, 1)
    viewer.element.style.width = '240px'
    await waitFor(() => expect(image.getBoundingClientRect().width).toBeCloseTo(360, 1))
    await expect(image.getBoundingClientRect().height).toBeCloseTo(240, 1)
  }
  finally {
    viewer.destroy()
  }
})

MixedContent.test('已放大的预览原位升级，点击原始大小只使用原图分辨率', async () => {
  let release!: (src: string) => void
  const original = new Promise<string>((resolve) => {
    release = resolve
  })
  let displayed = false
  const viewer = openLightbox([{ kind: 'image', src: picture, originalSrc: () => original }], {
    transition: 'none',
    onOriginalChange: (_, state) => { displayed = state.status === 'ready' },
  })
  try {
    const image = viewer.image!.element
    viewer.element.style.width = '300px'
    viewer.element.style.height = '240px'
    await waitFor(() => expect(image.getBoundingClientRect().width).toBeCloseTo(300, 1))
    const anchor = { bubbles: true, clientX: 195, clientY: 130 }
    image.dispatchEvent(new WheelEvent('wheel', { ...anchor, deltaY: -120 }))
    await waitFor(() => expect(image.getBoundingClientRect().width).toBeCloseTo(450, 2))
    const zoomed = image.getBoundingClientRect()
    release('data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" width="360" height="240"/>')
    await waitFor(() => expect(displayed).toBe(true))
    const upgraded = image.getBoundingClientRect()
    await expect(upgraded.width).toBeCloseTo(zoomed.width, 1)
    await expect(upgraded.x).toBeCloseTo(zoomed.x, 1)
    await expect(upgraded.y).toBeCloseTo(zoomed.y, 1)

    image.dispatchEvent(new MouseEvent('click', anchor))
    await waitFor(() => expect(image.getBoundingClientRect().width).toBeCloseTo(300, 1))
    image.dispatchEvent(new MouseEvent('click', anchor))
    await waitFor(() => expect(image.getBoundingClientRect().width).toBeCloseTo(360, 1))
  }
  finally {
    viewer.destroy()
  }
})
