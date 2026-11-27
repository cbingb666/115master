import type { ImageFit, ImageLoader, ImageProps } from '@115master/ui'
import { Image } from '@115master/ui'
import { expect, waitFor, within } from 'storybook/test'
import { h } from 'vue'
import preview from '../../../.storybook/preview'

const fits = [
  'cover',
  'contain',
] as const satisfies readonly ImageFit[]

const picture = `data:image/svg+xml,${encodeURIComponent(`
  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 200">
    <defs><linearGradient id="g"><stop stop-color="#2563eb"/><stop offset="1" stop-color="#8b5cf6"/></linearGradient></defs>
    <rect width="320" height="200" fill="url(#g)"/>
    <circle cx="250" cy="50" r="28" fill="#fff" opacity=".8"/>
    <path d="M0 175l85-75 55 45 45-35 135 90H0z" fill="#fff" opacity=".75"/>
  </svg>
`)}`

const pending: ImageLoader = {
  key: 'storybook-pending',
  load: () => new Promise(() => {}),
}

const broken: ImageLoader = {
  key: 'storybook-error',
  load: async () => { throw new Error('Image failed to load') },
}

function fallback() {
  return h(
    'svg',
    {
      'aria-hidden': 'true',
      'class': 'size-full text-base-content/40',
      'fill': 'none',
      'viewBox': '0 0 24 24',
      'stroke': 'currentColor',
      'stroke-width': '1.5',
    },
    [
      h('path', {
        'd': 'M4 3.75h16v16.5H4zM4 16l4.5-4.5 3.25 3.25 2.25-2.25 6 6',
        'stroke-linecap': 'round',
        'stroke-linejoin': 'round',
      }),
      h('circle', { cx: '15.5', cy: '8.5', r: '1.5' }),
    ],
  )
}

const meta = preview.meta({
  title: 'UI/Image',
  component: Image,
  args: {
    src: picture,
    alt: 'Abstract landscape',
    fit: 'cover',
    imgClass: '',
    lazy: false,
    draggable: true,
  } satisfies ImageProps,
  argTypes: {
    fit: { control: 'inline-radio', options: fits },
  },
  render: args => ({
    components: { Image },
    setup: () => ({ args }),
    template: `
      <div class="p-6">
        <Image v-bind="args" class="h-24 w-32 rounded-lg" />
      </div>
    `,
  }),
  parameters: {
    docs: {
      description: {
        component:
          'Image 管理图片的加载、成功和错误状态，并允许注入异步 loader。调用方负责尺寸、替代文本、应用来源适配与自定义回退；组件不拥有请求、缓存或图片业务策略。',
      },
    },
  },
  tags: ['autodocs', 'test'],
})

export const Default = meta.story({
  name: '默认',
})

export const Cover = meta.story({
  name: 'Cover（无圆角 / 圆角 / 圆形）',
  render: args => ({
    components: { Image },
    setup: () => ({ args }),
    template: `
      <div class="flex items-center gap-4 p-6">
        <Image v-bind="args" class="h-24 w-32" fit="cover" />
        <Image v-bind="args" class="h-24 w-32 rounded-lg" fit="cover" />
        <Image v-bind="args" class="size-20 rounded-full border-2 border-primary" fit="cover" />
      </div>
    `,
  }),
})

export const Contain = meta.story({
  name: 'Contain',
  args: { fit: 'contain' },
  render: args => ({
    components: { Image },
    setup: () => ({ args }),
    template: `
      <div class="p-6">
        <Image v-bind="args" class="size-24 rounded-lg bg-base-200" />
      </div>
    `,
  }),
})

export const Loading = meta.story({
  name: '加载中',
  render: args => ({
    components: { Image },
    setup: () => ({ args, pending }),
    template: `
      <div class="p-6">
        <Image v-bind="args" :loader="pending" class="size-48 rounded-lg" />
      </div>
    `,
  }),
})

Loading.test('keeps loading skeleton below an overlapping raised sibling layer', async ({ canvasElement }) => {
  const image = canvasElement.querySelector<HTMLElement>('[data-ui-image]')
  const container = image?.parentElement

  if (!image || !container)
    throw new Error('Loading story did not render the image container')

  const header = document.createElement('div')
  header.className = 'ui-z-raised fixed inset-x-0 top-0 h-64'
  container.prepend(header)

  try {
    await waitFor(() => {
      expect(image.querySelector('.skeleton')).not.toBeNull()
      const rect = image.getBoundingClientRect()
      const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2)
      expect(hit).toBe(header)
    })
  }
  finally {
    header.remove()
  }
})

export const LoadError = meta.story({
  name: '加载失败',
  render: args => ({
    components: { Image },
    setup: () => ({ args, broken }),
    template: `
      <div class="p-6">
        <Image v-bind="args" :loader="broken" class="h-24 w-32 rounded-lg" />
      </div>
    `,
  }),
})

LoadError.test('centers the default failure feedback inside the image bounds', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const image = await canvas.findByRole('img', { name: 'Abstract landscape加载失败' })
  const feedback = await canvas.findByRole('alert')
  const message = feedback.querySelector<HTMLElement>('[data-ui-status-feedback-message]')

  await waitFor(() => {
    const imageBox = image.getBoundingClientRect()
    const feedbackBox = feedback.getBoundingClientRect()
    const messageBox = message?.getBoundingClientRect()

    expect(Math.abs(
      imageBox.left + imageBox.width / 2
      - (feedbackBox.left + feedbackBox.width / 2),
    )).toBeLessThanOrEqual(1)
    expect(Math.abs(
      imageBox.top + imageBox.height / 2
      - (feedbackBox.top + feedbackBox.height / 2),
    )).toBeLessThanOrEqual(1)
    expect(messageBox?.width ?? 0).toBeGreaterThan(1)
    expect(messageBox?.height ?? 0).toBeLessThanOrEqual(20)
  })
})

export const CompactLoadError = meta.story({
  name: '紧凑尺寸加载失败',
  render: args => ({
    components: { Image },
    setup: () => ({ args, broken }),
    template: `
      <div class="flex items-center gap-4 p-6">
        <Image v-bind="args" :loader="broken" alt="极小头像" class="size-8 rounded-full" />
        <Image v-bind="args" :loader="broken" alt="小头像" class="size-14 rounded-full" />
        <Image v-bind="args" :loader="broken" alt="圆形封面" class="size-20 rounded-full border-3 border-base-content/5" />
        <Image v-bind="args" :loader="broken" alt="标准卡片" class="h-24 w-32 rounded-lg" />
      </div>
    `,
  }),
})

CompactLoadError.test('scales icon size, applies content error color, and collapses text in compact bounds', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const tiny = await canvas.findByRole('img', { name: '极小头像加载失败' })
  const compact = await canvas.findByRole('img', { name: '圆形封面加载失败' })
  const regular = await canvas.findByRole('img', { name: '标准卡片加载失败' })

  const probe = document.createElement('span')
  probe.className = 'ui-text-error'
  compact.parentElement?.append(probe)
  const expectedErrorColor = getComputedStyle(probe).color
  probe.remove()

  await waitFor(() => {
    const tinyIconEl = tiny.querySelector<HTMLElement>('[data-ui-status-feedback-icon]')
    const compactBox = compact.getBoundingClientRect()
    const compactFeedbackEl = compact.querySelector<HTMLElement>('[data-ui-status-feedback]')
    const compactIconEl = compact.querySelector<HTMLElement>('[data-ui-status-feedback-icon]')
    const compactIcon = compactIconEl?.getBoundingClientRect()
    const compactMessage = compact.querySelector<HTMLElement>('[data-ui-status-feedback-message]')?.getBoundingClientRect()
    const regularIconEl = regular.querySelector<HTMLElement>('[data-ui-status-feedback-icon]')
    const regularMessage = regular.querySelector<HTMLElement>('[data-ui-status-feedback-message]')?.getBoundingClientRect()

    expect(compact.querySelector('.ui-image-fallback')?.getAttribute('title')).toBe('圆形封面加载失败')
    expect(compact.textContent).toContain('图片加载失败')
    expect(compactMessage?.width ?? 0).toBeLessThanOrEqual(1)
    expect(compactMessage?.height ?? 0).toBeLessThanOrEqual(1)
    expect(compactFeedbackEl && getComputedStyle(compactFeedbackEl).rowGap).toBe('0px')
    expect(tinyIconEl?.getBoundingClientRect().width ?? 0).toBeCloseTo(14, 0)
    expect(compactIcon?.width ?? 0).toBeCloseTo(24, 0)
    expect(regularIconEl?.getBoundingClientRect().width ?? 0).toBeCloseTo(20, 0)
    expect(compactIconEl && getComputedStyle(compactIconEl).color).toBe(expectedErrorColor)
    expect(regularIconEl && getComputedStyle(regularIconEl).color).toBe(expectedErrorColor)
    expect(Math.abs(
      compactBox.left + compactBox.width / 2
      - ((compactIcon?.left ?? 0) + (compactIcon?.width ?? 0) / 2),
    )).toBeLessThanOrEqual(1)
    expect(Math.abs(
      compactBox.top + compactBox.height / 2
      - ((compactIcon?.top ?? 0) + (compactIcon?.height ?? 0) / 2),
    )).toBeLessThanOrEqual(1)
    expect(regularMessage?.width ?? 0).toBeGreaterThan(1)
  })
})

export const AutoHeightLoadError = meta.story({
  name: '自动高度加载失败',
  render: args => ({
    components: { Image },
    setup: () => ({ args, broken }),
    template: `
      <div class="flex items-start gap-4 p-6">
        <Image v-bind="args" :loader="broken" alt="仅设宽度" class="w-32 rounded-lg" />
        <Image v-bind="args" :loader="broken" alt="最小高度" class="min-h-30 w-32 rounded-lg" />
      </div>
    `,
  }),
})

AutoHeightLoadError.test('preserves intrinsic height for width-only and min-height bounds', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const widthOnly = await canvas.findByRole('img', { name: '仅设宽度加载失败' })
  const minHeight = await canvas.findByRole('img', { name: '最小高度加载失败' })

  await waitFor(() => {
    const widthOnlyBox = widthOnly.getBoundingClientRect()
    const widthOnlyFeedback = widthOnly.querySelector<HTMLElement>('[data-ui-status-feedback]')?.getBoundingClientRect()
    const minHeightBox = minHeight.getBoundingClientRect()
    const minHeightFeedback = minHeight.querySelector<HTMLElement>('[data-ui-status-feedback]')?.getBoundingClientRect()

    expect(widthOnlyBox.height).toBeGreaterThanOrEqual(70)
    expect(widthOnlyFeedback?.height ?? 0).toBeGreaterThanOrEqual(70)
    expect(minHeightBox.height).toBeGreaterThanOrEqual(120)
    expect(minHeightFeedback?.height ?? 0).toBeGreaterThanOrEqual(120)
    expect(Math.abs(
      minHeightBox.top + minHeightBox.height / 2
      - ((minHeightFeedback?.top ?? 0) + (minHeightFeedback?.height ?? 0) / 2),
    )).toBeLessThanOrEqual(1)
  })
})

export const FallbackIcon = meta.story({
  name: '自定义错误回退',
  render: args => ({
    components: { Image },
    setup: () => ({ args, broken, fallback }),
    template: `
      <div class="p-6">
        <Image
          v-bind="args"
          :loader="broken"
          :fallback="fallback"
          class="size-16 rounded-lg bg-base-200"
          fit="contain"
        />
      </div>
    `,
  }),
})

export const EmptySrc = meta.story({
  name: '空来源',
  args: { src: '' },
  render: args => ({
    components: { Image },
    setup: () => ({ args }),
    template: `
      <div class="p-6">
        <Image v-bind="args" class="size-16 rounded-full" />
      </div>
    `,
  }),
})
