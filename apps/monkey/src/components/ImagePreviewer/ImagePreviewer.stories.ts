import type { Share } from '@115master/drive115'
import type { ImagePreviewPage, ImagePreviewSource } from '@/hooks/useDriveList/imagePreviewSource'
import { Button, setMotionPreference } from '@115master/ui'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { ref, watch } from 'vue'
import { Utils115 } from '@/utils/utils115'
import preview from '../../../.storybook/preview'
import { useImagePreviewer } from './useImagePreviewer'

function picture(position: number, original = false) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${original ? 1920 : 480}" height="${original ? 1440 : 360}" viewBox="0 0 640 480"><rect width="640" height="480" fill="${original ? '#164e63' : '#334155'}"/><circle cx="${160 + position * 80}" cy="200" r="80" fill="#fef3c7"/><path d="M0 400L160 260L320 400L480 280L640 400V480H0Z" fill="#0e7490"/></svg>`
  return `data:image/svg+xml,${encodeURIComponent(svg)}`
}

const files = ['第一页.png', '中间页.png', '最后一页.png'].map((name, index) => ({
  fc: 1,
  fid: String(index + 1),
  pc: `fixture-image-${index + 1}`,
  n: name,
  s: 1024,
  u: picture(index),
})) as Share.Entity.FileItem[]

const bulkFiles = Array.from({ length: 200 }, (_, index) => ({ ...files[1]!, fid: `bulk-${index}`, pc: `bulk-${index}`, n: `图片 ${index + 1}.png`, u: picture(index % 4) }))

const largePageFiles = Array.from({ length: 1024 }, (_, index) => ({ ...bulkFiles[index % bulkFiles.length]!, fid: `bulk-${index}`, pc: `bulk-${index}`, n: `图片 ${index + 1}.png` }))

const prefetchFiles = Array.from({ length: 5 }, (_, index) => ({
  ...files[1]!,
  fid: `current-${index}`,
  pc: `fixture-current-${index}`,
  n: `当前页第 ${index + 1} 张.png`,
}))

function delayOriginal(signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', abort)
      resolve()
    }, 4000)
    function abort() {
      clearTimeout(timer)
      reject(signal.reason)
    }
    signal.addEventListener('abort', abort, { once: true })
  })
}

const meta = preview.meta({
  title: 'App/ImagePreviewer',
  tags: ['autodocs', 'test'],
  parameters: {
    controls: { disable: true },
    docs: { description: { component: '在当前文件列表中查看原图，跨过无图片的页继续浏览。翻页失败保留当前图片，关闭后取消尚未完成的加载。' } },
  },
  render: () => ({
    components: { Button },
    setup() {
      const scenario = ref('normal')
      const outcome = ref('尚未翻页')
      const pageReads = ref(0)
      const originalPrefetches = ref(0)
      const originalCacheHits = ref(0)
      const originals = new Map<string, { src: string, original: boolean }>()
      const previewer = useImagePreviewer({
        createLoader: () => ({
          async load(item, signal) {
            signal.throwIfAborted()
            const cached = originals.get(item.pc)
            if (scenario.value === 'original-prefetch' && cached) {
              originalCacheHits.value++
              return cached
            }
            if (scenario.value === 'delayed')
              await delayOriginal(signal)
            if (scenario.value === 'fallback')
              return { src: item.u, original: false, reason: '原图解码较慢' }
            const position = item.fc === 1 && item.fid.startsWith('bulk-') ? Number(item.fid.slice(5)) % 4 : item.fc === 1 && item.fid.startsWith('current-') ? 1 : Number(item.fc === 1 ? item.fid : 1) - 1
            const result = { src: picture(position, true), original: true }
            if (scenario.value === 'original-prefetch')
              originals.set(item.pc, result)
            return result
          },
          async prefetch(item, signal) {
            signal.throwIfAborted()
            if (scenario.value !== 'original-prefetch' || item.fc !== 1)
              return { src: item.u, original: false }
            const cached = originals.get(item.pc)
            if (cached)
              return cached
            const result = { src: picture(Number(item.fid.slice(5)) % 4, true), original: true }
            originals.set(item.pc, result)
            originalPrefetches.value++
            return result
          },
          dispose() { originals.clear() },
        }),
      })

      function open() {
        const mode = scenario.value
        const initialPage = mode === 'first-page' ? 1 : 2
        let firstPage = initialPage
        let lastPage = initialPage
        let failures = 0
        const largePage = mode === 'large-page' || mode === 'large-page-end'
        const paged = mode === 'bulk' || mode === 'first-page' || mode === 'count-pending' || mode === 'original-prefetch' || largePage
        const pageSize = largePage ? 256 : 20
        const pageFiles = largePage ? largePageFiles : bulkFiles
        const controller = new AbortController()
        let positionsReady = mode !== 'count-pending'
        outcome.value = '尚未翻页'
        pageReads.value = 0
        originalPrefetches.value = 0
        originalCacheHits.value = 0
        const initial = mode === 'bulk-retry' ? bulkFiles.slice(0, 2) : paged ? pageFiles.slice((initialPage - 1) * pageSize, pageSize * initialPage) : mode === 'prefetch' ? prefetchFiles : [files[1]!]
        const totalPages = paged ? pageFiles.length / pageSize : mode === 'prefetch' ? 3 : mode === 'slow-pages' ? 5 : 4
        const source: ImagePreviewSource & { signal: AbortSignal } = {
          signal: controller.signal,
          initial,
          initialPage,
          totalPages,
          getImagePosition(id) {
            if (!positionsReady)
              return { loaded: initial.length }
            const all = mode === 'bulk-retry' ? bulkFiles.slice(0, 46) : paged ? pageFiles : mode === 'prefetch' ? [files[0]!, ...prefetchFiles, files[2]!] : files
            return { index: all.findIndex(item => item.fid === id) + 1, total: all.length, loaded: all.length }
          },
          async prepareImagePositions() {
            if (positionsReady)
              return
            await new Promise(resolve => setTimeout(resolve, 100))
            controller.signal.throwIfAborted()
            positionsReady = true
          },
          get hasPrevious() { return mode !== 'bulk-retry' && firstPage > 1 },
          get hasNext() { return lastPage < totalPages },
          async load(direction, signal): Promise<ImagePreviewPage> {
            signal.throwIfAborted()
            controller.signal.throwIfAborted()
            pageReads.value++
            if ((mode === 'failure' && failures < 2) || (mode === 'bulk-retry' && failures < 1)) {
              failures++
              outcome.value = '翻页失败'
              throw new Error('示例分页暂不可用')
            }
            if (mode === 'slow-pages' && direction === 1 && lastPage === 2) {
              outcome.value = '正在预取相邻页'
              // 第一页在前台开始等待后到达，后续页保持等待，以暴露预取阻塞导航。
              await new Promise<void>((resolve, reject) => {
                const stop = watch(previewer.loading, (waiting) => {
                  if (waiting) {
                    cleanup()
                    resolve()
                  }
                })
                function cleanup() {
                  stop()
                  signal.removeEventListener('abort', abort)
                }
                function abort() {
                  cleanup()
                  reject(signal.reason)
                }
                signal.addEventListener('abort', abort, { once: true })
              })
              lastPage = 3
              outcome.value = '相邻页已到达'
              return { page: 3, items: [files[2]!], hasMore: true }
            }
            if (mode === 'pending' || mode === 'slow-pages') {
              outcome.value = mode === 'slow-pages' ? '后续页仍在加载' : '正在加载分页'
              return new Promise((_resolve, reject) => {
                signal.addEventListener('abort', () => {
                  outcome.value = '翻页已取消'
                  reject(signal.reason)
                }, { once: true })
              })
            }
            const page = direction === -1 ? --firstPage : ++lastPage
            if (mode === 'bulk-retry') {
              outcome.value = `已读取第 ${page} 页`
              return { page, items: page === 3 ? bulkFiles.slice(2, 42) : bulkFiles.slice(42, 46), hasMore: page < totalPages }
            }
            if (paged) {
              await new Promise(resolve => setTimeout(resolve, 100))
              return { page, items: pageFiles.slice((page - 1) * pageSize, page * pageSize), hasMore: direction === -1 ? page > 1 : page < totalPages }
            }
            outcome.value = `已读取第 ${page} 页`
            return {
              page,
              items: page === 1 ? [files[0]!] : page === totalPages ? [files[2]!] : [],
              hasMore: direction === -1 ? page > 1 : page < totalPages,
            }
          },
          dispose() { controller.abort() },
        }
        previewer.open(initial, initial[mode === 'large-page-end' ? initial.length - 4 : 0]!, source)
      }

      return { scenario, outcome, pageReads, originalPrefetches, originalCacheHits, previewer, open }
    },
    template: `
      <div class="flex flex-col items-start gap-4 p-6 sm:max-w-xl">
        <h2 class="text-lg font-medium">图片预览</h2>
        <p>从列表第 2 页打开图片，第 3 页没有图片。</p>
        <label class="flex flex-col gap-2" for="image-preview-scenario">
          分页加载情形
          <select id="image-preview-scenario" v-model="scenario" class="select">
            <option value="normal">正常加载</option>
            <option value="failure">首次加载失败</option>
            <option value="pending">等待加载</option>
            <option value="fallback">原图性能不足</option>
            <option value="delayed">原图延迟加载</option>
            <option value="bulk">大量图片</option>
            <option value="first-page">从第一页打开图片</option>
            <option value="count-pending">分页前获取图片计数</option>
            <option value="original-prefetch">相邻原图预加载</option>
            <option value="large-page">每页 256 张图片</option>
            <option value="large-page-end">大页末尾提前加载</option>
            <option value="bulk-retry">大页重试后连续翻图</option>
            <option value="prefetch">提前加载相邻页</option>
            <option value="slow-pages">后续预取页延迟</option>
          </select>
        </label>
        <Button @click="open">打开图片预览</Button>
        <output aria-label="预览状态">{{ previewer.isOpen.value ? '预览中' : '预览已关闭' }}</output>
        <output aria-label="翻页结果">{{ outcome }}</output>
        <output aria-label="读取分页次数">{{ pageReads }}</output>
        <output aria-label="预加载原图数量">{{ originalPrefetches }}</output>
        <output aria-label="原图缓存命中次数">{{ originalCacheHits }}</output>
      </div>
    `,
  }),
})

export const Default = meta.story({ name: '跨页图片预览' })

async function waitForOriginal(panel: ReturnType<typeof within>, position?: string) {
  await waitFor(() => {
    if (position)
      expect(panel.getByRole('status')).toHaveTextContent(position)
    expect(panel.getByRole('img', { name: '原图' })).toBeVisible()
  })
}

Default.test('显示原图，跳过无图片页并可向前跨页浏览', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const screen = within(canvasElement.ownerDocument.body)
  await userEvent.click(canvas.getByRole('button', { name: '打开图片预览' }))
  const dialog = await screen.findByRole('dialog')
  const panel = within(dialog)
  try {
    await waitForOriginal(panel, '2/3')
    await expect(await panel.findByRole('img', { name: files[1]!.n })).toHaveAttribute('src', picture(1, true))
    await userEvent.keyboard('{ArrowDown}')
    await waitForOriginal(panel, '3/3')
    await expect(await panel.findByRole('img', { name: files[2]!.n })).toBeVisible()
    await expect(panel.getByRole('button', { name: '下一张' })).toBeDisabled()
    await userEvent.click(panel.getByRole('button', { name: '上一张' }))
    await waitForOriginal(panel, '2/3')
    await userEvent.keyboard('{ArrowUp}')
    await waitForOriginal(panel, '1/3')
    await expect(await panel.findByRole('img', { name: files[0]!.n })).toBeVisible()
    await expect(panel.getByRole('button', { name: '上一张' })).toBeDisabled()
  }
  finally {
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  }
})

Default.test('打开期间切换动画偏好，仍可切图、直接缩放并关闭', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const screen = within(canvasElement.ownerDocument.body)
  try {
    setMotionPreference('standard')
    await userEvent.click(canvas.getByRole('button', { name: '打开图片预览' }))
    const dialog = await screen.findByRole('dialog')
    const panel = within(dialog)
    await waitForOriginal(panel, '2/3')
    const previous = panel.getByRole('button', { name: '上一张' })
    await expect(Number.parseFloat(getComputedStyle(previous).transitionDuration)).toBeGreaterThan(0)

    setMotionPreference('reduce')
    await waitFor(() => expect(Number.parseFloat(getComputedStyle(previous).transitionDuration)).toBe(0))
    await expect(panel.getByRole('status')).toHaveTextContent('2/3')
    const image = panel.getByRole('img', { name: files[1]!.n })
    const initial = await stableBounds(image)
    await userEvent.click(image)
    const zoomed = await stableBounds(image)
    await expect(zoomed.width).toBeGreaterThan(initial.width)
    await userEvent.keyboard('{ArrowRight}')
    await waitForOriginal(panel, '3/3')
    await userEvent.keyboard('{ArrowLeft}')
    await waitForOriginal(panel, '2/3')

    setMotionPreference('standard')
    await waitFor(() => expect(Number.parseFloat(getComputedStyle(previous).transitionDuration)).toBeGreaterThan(0))
    await userEvent.click(panel.getByRole('button', { name: '下一张' }))
    await waitForOriginal(panel, '3/3')
    await expect(panel.getByRole('img', { name: files[2]!.n })).toBeVisible()
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    await expect(canvas.getByRole('status', { name: '预览状态' })).toHaveTextContent('预览已关闭')
  }
  finally {
    try {
      await userEvent.keyboard('{Escape}')
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    }
    finally {
      setMotionPreference('system')
    }
  }
})

Default.test('分页失败保留当前原图，并允许再次翻页重试', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const screen = within(canvasElement.ownerDocument.body)
  await userEvent.selectOptions(canvas.getByRole('combobox', { name: '分页加载情形' }), 'failure')
  await userEvent.click(canvas.getByRole('button', { name: '打开图片预览' }))
  const panel = within(await screen.findByRole('dialog'))
  try {
    await waitForOriginal(panel, '2/3')
    await userEvent.click(await panel.findByRole('button', { name: '下一张' }))
    await userEvent.click(await panel.findByRole('button', { name: '查看图片加载错误' }))
    await expect(await panel.findByRole('tooltip')).toHaveTextContent('相邻页加载失败')
    await expect(panel.getByRole('img', { name: files[1]!.n })).toHaveAttribute('src', picture(1, true))
    await expect(panel.getByRole('button', { name: '下一张' })).toBeEnabled()
    await userEvent.click(await panel.findByRole('button', { name: '下一张' }))
    await waitForOriginal(panel, '3/3')
    await expect(await panel.findByRole('img', { name: files[2]!.n })).toBeVisible()
  }
  finally {
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  }
})

Default.test('关闭窗口取消等待中的翻页，并恢复列表操作', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const screen = within(canvasElement.ownerDocument.body)
  await userEvent.selectOptions(canvas.getByRole('combobox', { name: '分页加载情形' }), 'pending')
  await userEvent.click(canvas.getByRole('button', { name: '打开图片预览' }))
  const panel = within(await screen.findByRole('dialog'))
  await waitForOriginal(panel, '2/3')
  await userEvent.click(await panel.findByRole('button', { name: '下一张' }))
  await waitFor(() => expect(panel.getByRole('img', { name: '正在加载相邻图片' })).toBeVisible())
  await expect(panel.getByRole('button', { name: '下一张' })).toBeDisabled()
  await userEvent.keyboard('{Escape}')
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  await expect(canvas.getByRole('status', { name: '翻页结果' })).toHaveTextContent('翻页已取消')
  await expect(canvas.getByRole('status', { name: '预览状态' })).toHaveTextContent('预览已关闭')
  await expect(canvas.getByRole('button', { name: '打开图片预览' })).toBeEnabled()
})

Default.test('原图性能不足时显示预览图，仍可跨页并关闭窗口', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const screen = within(canvasElement.ownerDocument.body)
  await userEvent.selectOptions(canvas.getByRole('combobox', { name: '分页加载情形' }), 'fallback')
  await userEvent.click(canvas.getByRole('button', { name: '打开图片预览' }))
  const panel = within(await screen.findByRole('dialog'))
  try {
    const warning = await panel.findByRole('button', { name: '查看图片加载错误' })
    await expect(panel.getByRole('status')).toHaveTextContent('2/3')
    await expect(panel.getByRole('status')).not.toHaveTextContent('原图解码较慢')
    await expect(panel.queryByRole('img', { name: '预览图' })).not.toBeInTheDocument()
    await expect(panel.queryByRole('tooltip')).not.toBeInTheDocument()
    await userEvent.click(warning)
    const tooltip = await panel.findByRole('tooltip')
    await expect(tooltip).toHaveTextContent('原图解码较慢')
    await expect(warning).toHaveAttribute('aria-describedby', tooltip.id)
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(panel.queryByRole('tooltip')).not.toBeInTheDocument())
    await expect(screen.getByRole('dialog')).toBeVisible()
    await userEvent.click(warning)
    await expect(await panel.findByRole('tooltip')).toHaveTextContent('原图解码较慢')
    await expect(await panel.findByRole('img', { name: files[1]!.n })).toHaveAttribute('src', picture(1))
    await userEvent.click(await panel.findByRole('button', { name: '下一张' }))
    await waitFor(() => expect(panel.getByRole('status')).toHaveTextContent('3/3'))
    await expect(await panel.findByRole('button', { name: '查看图片加载错误' })).toBeVisible()
    await expect(panel.queryByRole('tooltip')).not.toBeInTheDocument()
    await expect(await panel.findByRole('img', { name: files[2]!.n })).toHaveAttribute('src', picture(2))
    await expect(panel.getByRole('button', { name: '下一张' })).toBeDisabled()
  }
  finally {
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  }
  await expect(canvas.getByRole('status', { name: '预览状态' })).toHaveTextContent('预览已关闭')
})

function nextFrame() {
  return new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
}

async function stableBounds(image: HTMLElement) {
  let previous = image.getBoundingClientRect()
  let stable = 0
  for (let frame = 0; frame < 120; frame++) {
    await nextFrame()
    const current = image.getBoundingClientRect()
    stable = (['x', 'y', 'width', 'height'] as const).every(key => Math.abs(current[key] - previous[key]) < 0.1) ? stable + 1 : 0
    if (stable >= 5)
      return current
    previous = current
  }
  throw new Error('图片位置未稳定，无法验证原图过渡')
}

function sampleBounds(image: HTMLElement) {
  const samples: DOMRect[] = []
  let frame = 0
  function sample() {
    samples.push(image.getBoundingClientRect())
    frame = requestAnimationFrame(sample)
  }
  sample()
  return {
    samples,
    stop: () => cancelAnimationFrame(frame),
  }
}

async function verifyOriginalTransition(canvasElement: HTMLElement, zoomed: boolean) {
  const { page } = await import('vitest/browser')
  const viewport = { width: window.innerWidth, height: window.innerHeight }
  const canvas = within(canvasElement)
  const screen = within(canvasElement.ownerDocument.body)
  let sampling: ReturnType<typeof sampleBounds> | undefined
  try {
    await page.viewport(800, 600)
    await userEvent.selectOptions(canvas.getByRole('combobox', { name: '分页加载情形' }), 'delayed')
    await userEvent.click(canvas.getByRole('button', { name: '打开图片预览' }))
    const panel = within(await screen.findByRole('dialog'))
    const image = await panel.findByRole('img', { name: files[1]!.n })
    await expect(image).toHaveAttribute('src', picture(1))
    const qualityIcon = panel.getByRole('img', { name: '正在加载原图' })
    await waitFor(() => expect(qualityIcon).toBeVisible())
    const status = panel.getByRole('status')
    const filename = within(status).getByTitle(files[1]!.n, { exact: true })
    const iconBefore = qualityIcon.getBoundingClientRect()
    const statusBefore = status.getBoundingClientRect()
    const filenameBefore = filename.getBoundingClientRect()
    const positionBefore = within(status).getByText('2/3', { exact: true }).getBoundingClientRect()
    await expect(iconBefore.width).toBeLessThanOrEqual(20)
    await expect(iconBefore.height).toBe(iconBefore.width)
    await expect(iconBefore.right).toBeLessThan(filenameBefore.left)
    await expect(Math.abs(iconBefore.y + iconBefore.height / 2 - (filenameBefore.top + positionBefore.bottom) / 2)).toBeLessThan(0.75)
    await expect(status).not.toHaveTextContent(/正在加载|预览图|原图/)
    const fitted = await stableBounds(image)
    const available = image.closest('.fancybox__slide')!.getBoundingClientRect()
    await expect(fitted.width / available.width > 0.98 || fitted.height / available.height > 0.98).toBe(true)
    await expect(fitted.top).toBeGreaterThanOrEqual(-0.75)
    await expect(fitted.bottom).toBeLessThanOrEqual(600.75)
    await expect(fitted.left).toBeGreaterThanOrEqual(-0.75)
    await expect(fitted.right).toBeLessThanOrEqual(800.75)
    const previousButton = panel.getByRole('button', { name: '上一张' })
    const nextButton = panel.getByRole('button', { name: '下一张' })
    const previousBounds = previousButton.getBoundingClientRect()
    const nextBounds = nextButton.getBoundingClientRect()
    await expect(Math.abs(previousBounds.y + previousBounds.height / 2 - 300)).toBeLessThan(2)
    await expect(Math.abs(nextBounds.y + nextBounds.height / 2 - 300)).toBeLessThan(2)
    await expect(previousBounds.x).toBeLessThan(80)
    await expect(nextBounds.right).toBeGreaterThan(720)
    if (zoomed) {
      for (let tick = 0; tick < 3; tick++) {
        image.dispatchEvent(new WheelEvent('wheel', {
          bubbles: true,
          cancelable: true,
          deltaY: -120,
          clientX: fitted.x + fitted.width / 2,
          clientY: fitted.y + fitted.height / 2,
        }))
        await stableBounds(image)
      }
      await waitFor(() => expect(image.getBoundingClientRect().width).toBeGreaterThan(800))
      await waitFor(() => expect(Number(getComputedStyle(previousButton).opacity)).toBe(0))
      const backdrop = canvasElement.ownerDocument.querySelector<HTMLElement>('.fancybox__backdrop')!
      await expect(Number(getComputedStyle(backdrop).opacity)).toBe(1)
      await expect(Number.parseFloat(getComputedStyle(previousButton).transitionDuration)).toBeGreaterThan(0)
      const enlarged = await stableBounds(image)
      await userEvent.pointer([
        { target: image, keys: '[MouseLeft>]', coords: { clientX: 400, clientY: 300 } },
        { target: image, coords: { clientX: 412, clientY: 308 } },
        { target: image, coords: { clientX: 424, clientY: 316 } },
        { target: image, coords: { clientX: 436, clientY: 324 } },
        { target: image, keys: '[/MouseLeft]', coords: { clientX: 436, clientY: 324 } },
      ])
      await waitFor(() => expect(Math.abs(image.getBoundingClientRect().x - enlarged.x)).toBeGreaterThan(1))
    }
    const before = await stableBounds(image)
    await expect(image).toHaveAttribute('src', picture(1))
    sampling = sampleBounds(image)
    await waitFor(() => expect(image).toHaveAttribute('src', picture(1, true)), { timeout: 5000 })
    await stableBounds(image)
    sampling.stop()
    await waitFor(() => expect(qualityIcon).toHaveAccessibleName('原图'))
    await expect(status).not.toHaveTextContent(/正在加载|预览图|原图/)
    for (const [element, initial] of [[status, statusBefore], [filename, filenameBefore], [qualityIcon, iconBefore]] as const) {
      const settled = element.getBoundingClientRect()
      for (const key of ['x', 'y', 'width', 'height'] as const)
        await expect(Math.abs(settled[key] - initial[key])).toBeLessThan(0.75)
    }
    await expect(sampling.samples.length).toBeGreaterThan(5)
    for (const key of ['x', 'y', 'width', 'height'] as const) {
      const drift = Math.max(...sampling.samples.map(bounds => Math.abs(bounds[key] - before[key])))
      await expect(drift).toBeLessThan(0.75)
    }
    if (zoomed) {
      image.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: -120, clientX: 400, clientY: 300 }))
      await waitFor(() => expect(image.getBoundingClientRect().width).toBeGreaterThan(before.width))
      const after = await stableBounds(image)
      await expect(after.width).toBeLessThan(before.width * 1.8)
      for (let tick = 0; tick < 10 && image.getBoundingClientRect().width > fitted.width + 1; tick++) {
        image.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: 120, clientX: 400, clientY: 300 }))
        await stableBounds(image)
      }
      await waitFor(() => expect(Number(getComputedStyle(previousButton).opacity)).toBe(1))
      await expect(previousButton).toBeVisible()
      await expect(nextButton).toBeVisible()
    }
  }
  finally {
    sampling?.stop()
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    await page.viewport(viewport.width, viewport.height)
  }
}

Default.test('原图清晰度渐进升级，过渡期间保持图片尺寸和位置', async ({ canvasElement }) => {
  await verifyOriginalTransition(canvasElement, false)
})

Default.test('放大拖动后升级原图，过渡期间保持尺寸和位置', async ({ canvasElement }) => {
  await verifyOriginalTransition(canvasElement, true)
})

Default.test('打开后提前接入相邻页，保持当前图片并允许直接跳转已加载图片', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const screen = within(canvasElement.ownerDocument.body)
  await userEvent.selectOptions(canvas.getByRole('combobox', { name: '分页加载情形' }), 'prefetch')
  await userEvent.click(canvas.getByRole('button', { name: '打开图片预览' }))
  const panel = within(await screen.findByRole('dialog'))
  try {
    await waitForOriginal(panel)
    await waitFor(() => expect(canvas.getByRole('status', { name: '翻页结果', hidden: true })).toHaveTextContent('已读取第 3 页'))
    await expect(await panel.findByRole('img', { name: prefetchFiles[0]!.n })).toBeVisible()
    await expect(panel.getByRole('status')).toHaveTextContent('2/7')
    await expect(canvas.getByRole('status', { name: '读取分页次数', hidden: true })).toHaveTextContent('1')
    const lastThumbnail = await panel.findByRole('button', { name: 'Slide to #6' })
    await userEvent.click(lastThumbnail)
    await waitFor(() => expect(panel.getByRole('status')).toHaveTextContent('7/7'))
    await expect(await panel.findByRole('img', { name: files[2]!.n })).toBeVisible()
    await expect(panel.getByRole('button', { name: '下一张' })).toBeDisabled()
    await expect(canvas.getByRole('status', { name: '读取分页次数', hidden: true })).toHaveTextContent('1')
  }
  finally {
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  }
})

Default.test('边界等待在相邻图片到达后立即切换，不等待后续预取页', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const screen = within(canvasElement.ownerDocument.body)
  await userEvent.selectOptions(canvas.getByRole('combobox', { name: '分页加载情形' }), 'slow-pages')
  await userEvent.click(canvas.getByRole('button', { name: '打开图片预览' }))
  const panel = within(await screen.findByRole('dialog'))
  try {
    await waitFor(() => expect(canvas.getByRole('status', { name: '翻页结果', hidden: true })).toHaveTextContent('正在预取相邻页'))
    await waitForOriginal(panel)
    await userEvent.click(panel.getByRole('button', { name: '下一张' }))
    await waitFor(() => expect(canvas.getByRole('status', { name: '翻页结果', hidden: true })).toHaveTextContent('后续页仍在加载'))
    await expect(await panel.findByRole('img', { name: files[2]!.n })).toBeVisible()
    await expect(panel.getByRole('button', { name: '上一张' })).toBeEnabled()
    await expect(canvas.getByRole('status', { name: '读取分页次数', hidden: true })).toHaveTextContent('2')
    await userEvent.keyboard('{ArrowDown}')
    await waitFor(() => expect(panel.getByRole('img', { name: '正在加载相邻图片' })).toBeVisible())
    await expect(panel.getByRole('button', { name: '上一张' })).toBeEnabled()
    await userEvent.keyboard('{ArrowUp}')
    await waitFor(() => expect(panel.getByRole('status')).toHaveTextContent('2/3'))
    await waitFor(() => expect(panel.getByRole('img', { name: files[1]!.n })).toBeVisible())
  }
  finally {
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  }
})

Default.test('连续跨页翻图可回退，分批追加保持当前图片与顺序', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const screen = within(canvasElement.ownerDocument.body)
  await userEvent.selectOptions(canvas.getByRole('combobox', { name: '分页加载情形' }), 'bulk')
  await userEvent.click(canvas.getByRole('button', { name: '打开图片预览' }))
  const panel = within(await screen.findByRole('dialog'))
  try {
    for (let position = 22; position <= 65; position++) {
      await userEvent.keyboard('{ArrowDown}')
      await waitFor(() => expect(panel.getByRole('status')).toHaveTextContent(`${position}/200`))
    }
    for (let position = 64; position >= 45; position--) {
      await userEvent.keyboard('{ArrowUp}')
      await waitFor(() => expect(panel.getByRole('status')).toHaveTextContent(`${position}/200`))
    }
    await expect(await panel.findByRole('img', { name: '图片 45.png' })).toBeVisible()
  }
  finally {
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  }
})

Default.test('分页重试分批插入时回退再前进，后续页面不会插入当前页中间', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const screen = within(canvasElement.ownerDocument.body)
  await userEvent.selectOptions(canvas.getByRole('combobox', { name: '分页加载情形' }), 'bulk-retry')
  await userEvent.click(canvas.getByRole('button', { name: '打开图片预览' }))
  const panel = within(await screen.findByRole('dialog'))
  try {
    await waitFor(() => expect(canvas.getByRole('status', { name: '翻页结果', hidden: true })).toHaveTextContent('翻页失败'))
    await userEvent.keyboard('{ArrowDown}')
    await waitFor(() => expect(panel.getByRole('status')).toHaveTextContent('2/46'))
    await userEvent.keyboard('{ArrowDown}')
    await panel.findByRole('button', { name: 'Slide to #6' })
    await expect(panel.queryByRole('button', { name: 'Slide to #42' })).not.toBeInTheDocument()
    await waitFor(() => expect(panel.getByRole('status')).toHaveTextContent('3/46'))
    await userEvent.keyboard('{ArrowUp}{ArrowDown}')
    await expect(panel.getByRole('status')).toHaveTextContent('3/46')
    await expect(canvas.getByRole('status', { name: '翻页结果', hidden: true })).toHaveTextContent('已读取第 3 页')
    for (let position = 4; position <= 46; position++) {
      await userEvent.keyboard('{ArrowDown}')
      await waitFor(() => expect(panel.getByRole('status')).toHaveTextContent(`${position}/46`))
      await waitFor(() => expect(panel.getByRole('img', { name: `图片 ${position}.png` })).toBeVisible())
    }
    await expect(canvas.getByRole('status', { name: '读取分页次数', hidden: true })).toHaveTextContent('3')
  }
  finally {
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  }
})

Default.test('大页连续翻图后仍可用缩略图定位并回退', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const screen = within(canvasElement.ownerDocument.body)
  await userEvent.selectOptions(canvas.getByRole('combobox', { name: '分页加载情形' }), 'large-page')
  await userEvent.click(canvas.getByRole('button', { name: '打开图片预览' }))
  const panel = within(await screen.findByRole('dialog'))
  try {
    for (let position = 258; position <= 287; position++) {
      await userEvent.keyboard('{ArrowDown}')
      await expect(panel.getByRole('status')).toHaveTextContent(`${position}/1024`)
    }
    await userEvent.click(await panel.findByRole('button', { name: 'Slide to #30' }))
    await waitFor(() => expect(panel.getByRole('status')).toHaveTextContent('286/1024'))
    await userEvent.keyboard('{ArrowUp}')
    await waitFor(() => expect(panel.getByRole('img', { name: '图片 285.png' })).toBeVisible())
  }
  finally {
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  }
})

Default.test('大页追加后调整窗口和切换缩略图，保持当前图片并能定位相邻图片', async ({ canvasElement }) => {
  const { page } = await import('vitest/browser')
  const viewport = { width: window.innerWidth, height: window.innerHeight }
  const canvas = within(canvasElement)
  const screen = within(canvasElement.ownerDocument.body)
  await userEvent.selectOptions(canvas.getByRole('combobox', { name: '分页加载情形' }), 'large-page-end')
  await userEvent.click(canvas.getByRole('button', { name: '打开图片预览' }))
  const panel = within(await screen.findByRole('dialog'))
  try {
    await waitForOriginal(panel, '509/1024')
    for (let position = 510; position <= 517; position++) {
      await userEvent.keyboard('{ArrowDown}')
      await waitFor(() => expect(panel.getByRole('status')).toHaveTextContent(`${position}/1024`))
    }
    await page.viewport(900, 700)
    const image = await panel.findByRole('img', { name: '图片 517.png' })
    const bounds = await stableBounds(image)
    await expect(bounds.left).toBeGreaterThanOrEqual(-1)
    await expect(bounds.right).toBeLessThanOrEqual(901)
    const thumbs = canvasElement.ownerDocument.querySelector<HTMLElement>('.fancybox__thumbs')!
    const toggle = panel.getByRole('button', { name: 'Toggle thumbnails' })
    await userEvent.click(toggle)
    await waitFor(() => expect(thumbs.getBoundingClientRect().height).toBeLessThan(1))
    await userEvent.click(toggle)
    await waitFor(() => expect(thumbs.getBoundingClientRect().height).toBeGreaterThan(70))
    await userEvent.click(await panel.findByRole('button', { name: 'Slide to #260' }))
    await waitFor(() => expect(panel.getByRole('status')).toHaveTextContent('516/1024'))
    await expect(await panel.findByRole('img', { name: '图片 516.png' })).toBeVisible()
    await expect(canvas.getByRole('status', { name: '读取分页次数', hidden: true })).toHaveTextContent('1')
  }
  finally {
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    await page.viewport(viewport.width, viewport.height)
  }
})

Default.test('大页前插保持图片顺序，返回原页不重复请求', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const screen = within(canvasElement.ownerDocument.body)
  await userEvent.selectOptions(canvas.getByRole('combobox', { name: '分页加载情形' }), 'large-page')
  await userEvent.click(canvas.getByRole('button', { name: '打开图片预览' }))
  const panel = within(await screen.findByRole('dialog'))
  try {
    await userEvent.keyboard('{ArrowUp}')
    await waitFor(() => expect(panel.getByRole('status')).toHaveTextContent('256/1024'))
    await expect(await panel.findByRole('img', { name: '图片 256.png' })).toBeVisible()
    await userEvent.keyboard('{ArrowDown}')
    await waitFor(() => expect(panel.getByRole('status')).toHaveTextContent('257/1024'))
    await userEvent.click(panel.getByRole('button', { name: '上一张' }))
    await waitFor(() => expect(panel.getByRole('status')).toHaveTextContent('256/1024'))
    await expect(canvas.getByRole('status', { name: '读取分页次数', hidden: true })).toHaveTextContent('1')
  }
  finally {
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  }
})

Default.test('缩略图解码完成后显示，来回切换不重新隐藏已就绪图片', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const screen = within(canvasElement.ownerDocument.body)
  const decode = HTMLImageElement.prototype.decode
  let release = () => {}
  let ready = new Promise<void>((resolve) => {
    release = resolve
  })
  /** 模拟渐进图片已可绘制，但浏览器尚未完成解码的窗口。 */
  HTMLImageElement.prototype.decode = async function () {
    await decode.call(this)
    if (this.alt.startsWith('Thumbnail #'))
      await ready
  }
  try {
    await userEvent.selectOptions(canvas.getByRole('combobox', { name: '分页加载情形' }), 'bulk')
    await userEvent.click(canvas.getByRole('button', { name: '打开图片预览' }))
    const panel = within(await screen.findByRole('dialog'))
    const thumb = panel.getByAltText('Thumbnail #2') as HTMLImageElement
    await waitFor(() => expect(thumb.naturalWidth).toBeGreaterThan(0))
    await waitForOriginal(panel)
    await expect(panel.getByRole('button', { name: 'Slide to #2' })).toBeVisible()
    await expect(thumb).not.toBeVisible()
    release()
    await waitFor(() => expect(thumb).toBeVisible())
    const source = thumb.src
    ready = new Promise<void>((resolve) => {
      release = resolve
    })
    await userEvent.click(panel.getByRole('button', { name: 'Slide to #2' }))
    await waitFor(() => expect(panel.getByRole('status')).toHaveTextContent('22/200'))
    await userEvent.keyboard('{ArrowUp}')
    await waitFor(() => expect(panel.getByRole('status')).toHaveTextContent('21/200'))
    await expect(thumb).toBeVisible()
    await expect(panel.getByRole('img', { name: 'Thumbnail #2' })).toBe(thumb)
    await expect(thumb).toHaveAttribute('src', source)
  }
  finally {
    release()
    HTMLImageElement.prototype.decode = decode
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  }
})

Default.test('预加载相邻原图不切换主图，下一张直接复用原图缓存', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const screen = within(canvasElement.ownerDocument.body)
  await userEvent.selectOptions(canvas.getByRole('combobox', { name: '分页加载情形' }), 'original-prefetch')
  await userEvent.click(canvas.getByRole('button', { name: '打开图片预览' }))
  const panel = within(await screen.findByRole('dialog'))
  try {
    await waitForOriginal(panel, '21/200')
    const preloaded = canvas.getByRole('status', { name: '预加载原图数量', hidden: true })
    await waitFor(() => expect(Number(preloaded.textContent)).toBeGreaterThanOrEqual(2))
    await expect(Number(preloaded.textContent)).toBeLessThanOrEqual(4)
    await expect(await panel.findByRole('img', { name: '图片 21.png' })).toBeVisible()
    await userEvent.keyboard('{ArrowDown}')
    await waitForOriginal(panel, '22/200')
    await expect(canvas.getByRole('status', { name: '原图缓存命中次数', hidden: true })).toHaveTextContent('1')
    await expect(canvas.getByRole('status', { name: '读取分页次数', hidden: true })).toHaveTextContent('0')
  }
  finally {
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  }
})

Default.test('未追加分页时显示完整图片序号和总数，计数只显示数字', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const screen = within(canvasElement.ownerDocument.body)
  await userEvent.selectOptions(canvas.getByRole('combobox', { name: '分页加载情形' }), 'count-pending')
  await userEvent.click(canvas.getByRole('button', { name: '打开图片预览' }))
  const panel = within(await screen.findByRole('dialog'))
  try {
    await expect(await panel.findByText('21/200')).toBeVisible()
    await expect(canvas.getByRole('status', { name: '读取分页次数', hidden: true })).toHaveTextContent('0')
    await expect(panel.queryByRole('button', { name: 'Slide to #21' })).not.toBeInTheDocument()
    await expect(panel.getByRole('status')).not.toHaveTextContent('已加载')
  }
  finally {
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  }
})

Default.test('第一页初始化、翻图及分页追加都按当前缩略图居中', async ({ canvasElement }) => {
  const { page } = await import('vitest/browser')
  const viewport = { width: window.innerWidth, height: window.innerHeight }
  const canvas = within(canvasElement)
  const screen = within(canvasElement.ownerDocument.body)
  try {
    // 20 张缩略图能够放下时，也应与追加成长列表后采用相同的定位方式。
    await page.viewport(1280, 800)
    await userEvent.selectOptions(canvas.getByRole('combobox', { name: '分页加载情形' }), 'first-page')
    await userEvent.click(canvas.getByRole('button', { name: '打开图片预览' }))
    const dialog = await screen.findByRole('dialog')
    const panel = within(dialog)
    const reads = canvas.getByRole('status', { name: '读取分页次数', hidden: true })
    const expectCentered = async (number: number) => {
      await waitFor(() => {
        expect(panel.getByRole('status')).toHaveTextContent(`${number}/200`)
        const thumb = panel.getByRole('button', { name: `Slide to #${number}` }).getBoundingClientRect()
        const bounds = dialog.getBoundingClientRect()
        expect(Math.abs(thumb.x + thumb.width / 2 - bounds.x - bounds.width / 2)).toBeLessThan(8)
      })
    }
    await expectCentered(1)
    await expect(reads).toHaveTextContent('0')
    await userEvent.keyboard('{ArrowDown}')
    await expectCentered(2)
    await userEvent.keyboard('{ArrowDown}{ArrowDown}{ArrowDown}{ArrowDown}{ArrowDown}{ArrowDown}')
    await waitFor(() => expect(Number(reads.textContent)).toBeGreaterThan(0))
    await expectCentered(8)
    await page.viewport(1920, 900)
    await expectCentered(8)
  }
  finally {
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    await page.viewport(viewport.width, viewport.height)
  }
})

/** 在缩略条上执行真实拖拽，保持预览主图不被直接操作。 */
async function dragImageThumbnails(panel: ReturnType<typeof within>, direction: -1 | 1) {
  const pointer = userEvent.setup()
  const buttons: HTMLElement[] = panel.getAllByRole('button', { name: /^Slide to #/ })
  const width = buttons[0]!.ownerDocument.defaultView!.innerWidth
  const candidates = buttons.map(button => ({ button, bounds: button.getBoundingClientRect() }))
    .filter(({ bounds }) => bounds.width > 0 && bounds.left >= 0 && bounds.right <= width)
  const chosen = direction === 1 ? candidates[candidates.length - 1] : candidates[0]
  if (!chosen)
    throw new Error('缩略条没有可拖拽的图片')
  const { button, bounds } = chosen
  const x = bounds.x + bounds.width / 2
  const y = bounds.y + bounds.height / 2
  const end = direction === 1 ? 20 : width - 20
  const steps = Array.from({ length: 10 }, (_, index) => ({
    target: button.ownerDocument.body,
    coords: { clientX: x + (end - x) * (index + 1) / 10, clientY: y },
  }))
  await pointer.pointer([
    { target: button, keys: '[MouseLeft>]', coords: { clientX: x, clientY: y } },
    ...steps,
  ])
  try {
    // 等待原生轮播实际移动，避免连续手势在惯性动画启动前覆盖彼此。
    await waitFor(() => expect(Math.abs(button.getBoundingClientRect().x - bounds.x)).toBeGreaterThan(direction === -1 ? 2 : Math.abs(end - x) * 0.75))
  }
  finally {
    await pointer.pointer({ target: button.ownerDocument.body, keys: '[/MouseLeft]', coords: { clientX: end, clientY: y } })
  }
}

function visibleImageThumbnail(panel: ReturnType<typeof within>, first: number, last: number) {
  const buttons: HTMLElement[] = panel.queryAllByRole('button', { name: /^Slide to #/ })
  return buttons.find((button) => {
    const index = Number(button.getAttribute('aria-label')?.match(/#(\d+)/)?.[1])
    const bounds = button.getBoundingClientRect()
    const width = button.ownerDocument.defaultView!.innerWidth
    return index >= first && index <= last && bounds.width > 0 && bounds.left >= 0 && bounds.right <= width
  })
}

async function waitForThumbnailStill(panel: ReturnType<typeof within>, first: number, last: number) {
  let previous = ''
  let stable = 0
  let button: HTMLElement | undefined
  await waitFor(() => {
    button = visibleImageThumbnail(panel, first, last)
    expect(button).toBeDefined()
    const state = `${button!.getAttribute('aria-label')}:${button!.getBoundingClientRect().x}`
    stable = state === previous ? stable + 1 : 0
    previous = state
    expect(stable).toBeGreaterThanOrEqual(6)
  }, { timeout: 3000 })
  return button!
}

Default.test('向前拖动缩略条加载上一页并保持当前图片', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const screen = within(canvasElement.ownerDocument.body)
  await userEvent.selectOptions(canvas.getByRole('combobox', { name: '分页加载情形' }), 'large-page')
  await userEvent.click(canvas.getByRole('button', { name: '打开图片预览' }))
  const panel = within(await screen.findByRole('dialog'))
  const reads = canvas.getByRole('status', { name: '读取分页次数', hidden: true })
  try {
    await dragImageThumbnails(panel, -1)
    await waitFor(() => expect(reads).toHaveTextContent('1'))
    await waitFor(() => expect(panel.getByRole('status')).toHaveTextContent('257/1024'))
    await dragImageThumbnails(panel, -1)
    const previous = await waitForThumbnailStill(panel, 1, 240)
    const { userEvent: native } = await import('vitest/browser')
    await native.click(previous)
    await waitFor(() => expect(panel.getByText(/^(?:[1-9]|[1-9]\d|1\d\d|2[0-4]\d|25[0-6])\/1024$/)).toBeVisible())
    await expect(reads).toHaveTextContent('1')
  }
  finally {
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  }
})

Default.test('向后拖动缩略条加载下一页并保持当前图片', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const screen = within(canvasElement.ownerDocument.body)
  await userEvent.selectOptions(canvas.getByRole('combobox', { name: '分页加载情形' }), 'large-page')
  await userEvent.click(canvas.getByRole('button', { name: '打开图片预览' }))
  const panel = within(await screen.findByRole('dialog'))
  const reads = canvas.getByRole('status', { name: '读取分页次数', hidden: true })
  try {
    for (let attempt = 0; attempt < 24 && !visibleImageThumbnail(panel, 257, 512); attempt++)
      await dragImageThumbnails(panel, 1)
    await waitFor(() => expect(reads).toHaveTextContent('1'))
    await expect(panel.getByRole('status')).toHaveTextContent('257/1024')
    const next = await waitForThumbnailStill(panel, 257, 512)
    const { userEvent: native } = await import('vitest/browser')
    await native.click(next)
    await waitFor(() => expect(panel.getByText(/^(?:5(?:1[3-9]|[2-9]\d)|6\d\d|7[0-5]\d|76[0-8])\/1024$/)).toBeVisible())
    await expect(reads).toHaveTextContent('1')
  }
  finally {
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  }
})

Default.test('主预览仍在解码缩略图时先显示原图，迟到缩略图不覆盖或重置缩放', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const screen = within(canvasElement.ownerDocument.body)
  const decode = HTMLImageElement.prototype.decode
  let releasePreview!: () => void
  let previewWaiting = false
  const previewGate = new Promise<void>(resolve => releasePreview = resolve)
  HTMLImageElement.prototype.decode = async function () {
    const src = this.src
    await decode.call(this)
    if (src === picture(1) && this.closest('.f-panzoom__viewport')) {
      previewWaiting = true
      await previewGate
    }
  }
  try {
    await userEvent.click(canvas.getByRole('button', { name: '打开图片预览' }))
    const dialog = await screen.findByRole('dialog')
    const panel = within(dialog)
    await waitFor(() => expect(previewWaiting).toBe(true))
    // 此时缩略图始终未就绪，原图必须能独立显示。
    await waitForOriginal(panel, '2/3')
    const image = panel.getByRole('img', { name: files[1]!.n })
    await expect(image).toHaveAttribute('src', picture(1, true))
    await expect(image).toBeVisible()
    await userEvent.click(image)
    const bounds = await stableBounds(image)
    releasePreview()
    const after = await stableBounds(image)
    await expect(image).toHaveAttribute('src', picture(1, true))
    for (const key of ['x', 'y', 'width', 'height'] as const)
      await expect(Math.abs(bounds[key] - after[key])).toBeLessThan(0.75)
  }
  finally {
    releasePreview()
    HTMLImageElement.prototype.decode = decode
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  }
})

Default.test('慢缩略图期间原图解码失败，仍可显示随后就绪的预览', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const screen = within(canvasElement.ownerDocument.body)
  const decode = HTMLImageElement.prototype.decode
  let releasePreview!: () => void
  const previewGate = new Promise<void>(resolve => releasePreview = resolve)
  HTMLImageElement.prototype.decode = async function () {
    if (this.src === picture(1, true))
      throw new Error('示例原图无法解码')
    await decode.call(this)
    if (this.src === picture(1) && this.closest('.f-panzoom__viewport'))
      await previewGate
  }
  try {
    await userEvent.click(canvas.getByRole('button', { name: '打开图片预览' }))
    const panel = within(await screen.findByRole('dialog'))
    await userEvent.click(await panel.findByRole('button', { name: '查看图片加载错误' }))
    await expect(await panel.findByRole('tooltip')).toHaveTextContent('原图暂不可用')
    await userEvent.keyboard('{Escape}')
    releasePreview()
    const image = await panel.findByRole('img', { name: files[1]!.n })
    await waitFor(() => expect(image).toBeVisible())
    await expect(image).toHaveAttribute('src', picture(1))
    await expect(panel.getByRole('button', { name: '查看图片加载错误' })).toBeVisible()
  }
  finally {
    releasePreview()
    HTMLImageElement.prototype.decode = decode
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  }
})

Default.test('慢缩略图期间连续切图，迟到的旧原图不覆盖当前图片', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const screen = within(canvasElement.ownerDocument.body)
  const decode = HTMLImageElement.prototype.decode
  let releaseOld!: () => void
  let oldOriginalWaiting = false
  const oldGate = new Promise<void>(resolve => releaseOld = resolve)
  HTMLImageElement.prototype.decode = async function () {
    const src = this.src
    await decode.call(this)
    if (src === picture(1, true)) {
      oldOriginalWaiting = true
      await oldGate
    }
    if (src === picture(1) && this.closest('.f-panzoom__viewport'))
      await oldGate
  }
  try {
    await userEvent.click(canvas.getByRole('button', { name: '打开图片预览' }))
    const panel = within(await screen.findByRole('dialog'))
    await waitFor(() => expect(oldOriginalWaiting).toBe(true))
    await userEvent.keyboard('{ArrowRight}{ArrowLeft}{ArrowRight}')
    await waitForOriginal(panel, '3/3')
    const image = panel.getByRole('img', { name: files[2]!.n })
    await expect(image).toHaveAttribute('src', picture(2, true))
    const before = await stableBounds(image)
    releaseOld()
    const after = await stableBounds(image)
    await expect(image).toHaveAttribute('src', picture(2, true))
    for (const key of ['x', 'y', 'width', 'height'] as const)
      await expect(Math.abs(before[key] - after[key])).toBeLessThan(0.75)
  }
  finally {
    releaseOld()
    HTMLImageElement.prototype.decode = decode
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  }
})

Default.test('原图首次接入时切走，返回后原图失败仍能恢复预览', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const screen = within(canvasElement.ownerDocument.body)
  const decode = HTMLImageElement.prototype.decode
  let releaseOld!: () => void
  let committingOriginal = false
  let holdPreview = true
  let failOriginal = false
  const oldGate = new Promise<void>(resolve => releaseOld = resolve)
  HTMLImageElement.prototype.decode = async function () {
    const src = this.src
    if (src === picture(1, true) && failOriginal)
      throw new Error('示例原图无法解码')
    await decode.call(this)
    if (src === picture(1, true) && this.closest('.f-panzoom__viewport')) {
      committingOriginal = true
      await oldGate
    }
    if (src === picture(1) && holdPreview && this.closest('.f-panzoom__viewport'))
      await oldGate
  }
  try {
    await userEvent.click(canvas.getByRole('button', { name: '打开图片预览' }))
    const panel = within(await screen.findByRole('dialog'))
    await waitFor(() => expect(committingOriginal).toBe(true))
    holdPreview = false
    await userEvent.keyboard('{ArrowRight}')
    await waitForOriginal(panel, '3/3')
    failOriginal = true
    releaseOld()
    await userEvent.keyboard('{ArrowLeft}')
    await userEvent.click(await panel.findByRole('button', { name: '查看图片加载错误' }))
    await expect(await panel.findByRole('tooltip')).toHaveTextContent('原图暂不可用')
    await userEvent.keyboard('{Escape}')
    const image = await panel.findByRole('img', { name: files[1]!.n })
    await waitFor(() => expect(image).toBeVisible())
    await expect(image).toHaveAttribute('src', picture(1))
  }
  finally {
    releaseOld()
    HTMLImageElement.prototype.decode = decode
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  }
})

Default.test('底部慢缩略图复用已显示的原图，保留节点和点击定位', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const screen = within(canvasElement.ownerDocument.body)
  const decode = HTMLImageElement.prototype.decode
  let release!: () => void
  const pending = new Promise<void>(resolve => release = resolve)
  HTMLImageElement.prototype.decode = async function () {
    const slow = this.alt === 'Thumbnail #1' && !this.src.startsWith('blob:')
    await decode.call(this)
    if (slow)
      await pending
  }
  try {
    await userEvent.selectOptions(canvas.getByRole('combobox', { name: '分页加载情形' }), 'bulk')
    await userEvent.click(canvas.getByRole('button', { name: '打开图片预览' }))
    const panel = within(await screen.findByRole('dialog'))
    const thumbnail = panel.getByAltText('Thumbnail #1') as HTMLImageElement
    const button = panel.getByRole('button', { name: 'Slide to #1' })
    await waitForOriginal(panel, '21/200')
    const before = await stableBounds(button)
    await waitFor(() => expect(thumbnail).toBeVisible())
    await expect(thumbnail.src.startsWith('blob:')).toBe(true)
    await expect(thumbnail.naturalWidth).toBeLessThanOrEqual(256)
    const local = thumbnail.src
    release()
    thumbnail.dispatchEvent(new Event('error'))
    await expect(thumbnail).toBeVisible()
    const after = await stableBounds(button)
    await expect(within(button).getByAltText('Thumbnail #1')).toBe(thumbnail)
    await expect(thumbnail).toHaveAttribute('src', local)
    for (const key of ['x', 'y', 'width', 'height'] as const)
      await expect(Math.abs(before[key] - after[key])).toBeLessThan(0.75)
    await userEvent.keyboard('{ArrowRight}')
    await waitForOriginal(panel, '22/200')
    await userEvent.click(button)
    await waitForOriginal(panel, '21/200')
    await expect(within(button).getByAltText('Thumbnail #1')).toBe(thumbnail)
    await expect(thumbnail).toHaveAttribute('src', local)
  }
  finally {
    release()
    HTMLImageElement.prototype.decode = decode
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  }
})

Default.test('缩略图加载失败后仍显示正常原图，并可缩放与往返切图', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const screen = within(canvasElement.ownerDocument.body)
  const getScaleThumbnail = Utils115.getScaleThumbnail
  const brokenPreview = 'data:image/png;base64,broken-preview'
  Utils115.getScaleThumbnail = (url, size) => url === picture(1) ? brokenPreview : getScaleThumbnail(url, size)
  try {
    await userEvent.click(canvas.getByRole('button', { name: '打开图片预览' }))
    const panel = within(await screen.findByRole('dialog'))
    await waitForOriginal(panel, '2/3')
    const image = panel.getByRole('img', { name: files[1]!.n }) as HTMLImageElement
    await expect(image).toHaveAttribute('src', picture(1, true))
    await expect(image).toBeVisible()
    await expect(image.naturalWidth).toBe(1920)
    const before = await stableBounds(image)
    await userEvent.click(image)
    const zoomed = await stableBounds(image)
    await expect(zoomed.width).toBeGreaterThan(before.width)
    await userEvent.keyboard('{ArrowRight}')
    await waitForOriginal(panel, '3/3')
    await userEvent.keyboard('{ArrowLeft}')
    await waitForOriginal(panel, '2/3')
    await expect(panel.getByRole('img', { name: files[1]!.n })).toBeVisible()
    await expect(panel.getByRole('status')).not.toHaveTextContent('原图暂不可用')
  }
  finally {
    Utils115.getScaleThumbnail = getScaleThumbnail
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  }
})
