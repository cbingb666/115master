import type { LoadingLayout, LoadingProps, LoadingSize, LoadingTone, LoadingVariant } from '@115master/ui'
import { Loading, Skeleton } from '@115master/ui'
import { expect, within } from 'storybook/test'
import preview from '../../../.storybook/preview'

const variants = ['spinner', 'text'] as const satisfies readonly LoadingVariant[]
const sizes = ['xs', 'sm', 'md', 'lg'] as const satisfies readonly LoadingSize[]
const layouts = ['inline', 'stack'] as const satisfies readonly LoadingLayout[]
const tones = ['primary', 'neutral'] as const satisfies readonly LoadingTone[]

const meta = preview.meta({
  title: 'UI/Loading',
  component: Loading,
  args: {
    variant: 'spinner',
    size: 'sm',
    layout: 'inline',
    tone: 'primary',
    label: 'Loading files',
    labelHidden: false,
    announce: true,
  } satisfies LoadingProps,
  argTypes: {
    variant: { control: 'inline-radio', options: variants },
    size: { control: 'inline-radio', options: sizes },
    layout: { control: 'inline-radio', options: layouts },
    tone: { control: 'inline-radio', options: tones },
  },
  render: args => ({
    components: { Loading },
    setup: () => ({ args }),
    template: '<div class="bg-base-100 p-6"><Loading v-bind="args" /></div>',
  }),
  parameters: {
    docs: {
      description: {
        component:
          'Loading 表达进行中的等待。`spinner` 用于操作或区域尚无内容可展示的等待；`text` 让调用方的说明文字保持可读并带有扫光。两者与 Skeleton 共用 `--ui-loading-*` 色调、节奏和减少动态效果降级。默认以 `role="status"` 播报；由外层区域声明 busy 状态时关闭 `announce`。',
      },
    },
  },
  tags: ['autodocs', 'test'],
})

export const Default = meta.story({
  name: '默认',
})

Default.test('announces the spinner with its visible label', async ({ canvasElement }) => {
  const status = within(canvasElement).getByRole('status')

  await expect(status).toHaveTextContent('Loading files')
  await expect(status).not.toHaveAttribute('aria-label')
})

export const Text = meta.story({
  name: '扫光文字',
  args: {
    variant: 'text',
    label: 'Generating preview…',
  },
})

Text.test('keeps the shimmer text readable as status content', async ({ canvasElement }) => {
  await expect(within(canvasElement).getByRole('status')).toHaveTextContent('Generating preview…')
})

export const Sizes = meta.story({
  name: '尺寸',
  parameters: {
    controls: { disable: true },
  },
  render: () => ({
    components: { Loading },
    setup: () => ({ sizes }),
    template: `
      <div class="grid gap-4 bg-base-100 p-6">
        <div v-for="size in sizes" :key="size" class="flex flex-wrap items-center gap-6">
          <Loading :size="size" :label="size" />
          <Loading :size="size" variant="text" :label="'Loading ' + size" />
        </div>
      </div>
    `,
  }),
})

export const Layouts = meta.story({
  name: '布局',
  parameters: {
    controls: { disable: true },
  },
  render: () => ({
    components: { Loading },
    template: `
      <div class="grid gap-6 bg-base-100 p-6 sm:grid-cols-2">
        <Loading layout="inline" label="Inline beside content" />
        <Loading layout="stack" size="lg" label="Stacked in an empty region" class="min-h-40 rounded-box bg-base-200" />
      </div>
    `,
  }),
})

export const Tones = meta.story({
  name: '色调',
  parameters: {
    controls: { disable: true },
  },
  render: () => ({
    components: { Loading },
    template: `
      <div class="flex flex-wrap items-center gap-6 bg-base-100 p-6">
        <Loading tone="primary" label="Primary" />
        <Loading tone="neutral" label="Neutral" />
      </div>
    `,
  }),
})

export const HiddenLabel = meta.story({
  name: '隐藏标签与静默',
  parameters: {
    controls: { disable: true },
  },
  render: () => ({
    components: { Loading },
    template: `
      <section aria-label="Folder" aria-busy="true" class="flex items-center gap-6 bg-base-100 p-6">
        <Loading label="Saving changes" label-hidden />
        <Loading label="Refreshing list" :announce="false" />
        <Loading :announce="false" />
      </section>
    `,
  }),
})

HiddenLabel.test('names hidden labels and silences unannounced indicators', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const statuses = canvas.getAllByRole('status')

  await expect(statuses).toHaveLength(1)
  await expect(canvas.getByRole('status', { name: 'Saving changes' })).toHaveTextContent('')
  const loaders = canvasElement.querySelectorAll('[data-ui-loading]')
  await expect(loaders[1]).toHaveTextContent('Refreshing list')
  await expect(loaders[1]).not.toHaveAttribute('role')
  await expect(loaders[1]).not.toHaveAttribute('aria-hidden')
  await expect(loaders[2]).toHaveAttribute('aria-hidden', 'true')
  await expect(loaders[2]).not.toHaveAttribute('role')
})

export const VisualContinuity = meta.story({
  name: '视觉连续性',
  parameters: {
    controls: { disable: true },
    docs: {
      description: {
        story: '同一卡片中并列 Skeleton、扫光文字与 Spinner，确认三者色调、扫光角度与节奏一致；减少动态效果时都退化为同一脉冲。',
      },
    },
  },
  render: () => ({
    components: { Loading, Skeleton },
    setup: () => ({ motions: ['standard', 'reduce'] as const }),
    template: `
      <div class="grid gap-6 bg-base-100 p-6 md:grid-cols-2">
        <section
          v-for="motion in motions"
          :key="motion"
          :aria-label="motion + ' motion'"
          :data-ui-motion="motion"
          :data-loading-motion="motion"
          aria-busy="true"
          class="grid gap-4 rounded-box border border-base-300 p-5"
        >
          <div class="flex items-center gap-3">
            <Skeleton shape="circle" class="size-10 shrink-0" />
            <div class="grid flex-1 gap-2">
              <Skeleton shape="line" class="h-3.5 w-3/5" />
              <Skeleton shape="line" class="h-3 w-2/5" />
            </div>
          </div>
          <Skeleton class="h-24 w-full" />
          <div class="flex flex-wrap items-center justify-between gap-4">
            <Loading variant="text" :label="'Loading ' + motion + ' details'" />
            <Loading :label="'Syncing ' + motion" />
          </div>
          <div v-if="motion === 'reduce'" data-ui-motion="standard" data-loading-nested-standard class="flex items-center gap-4 pt-2">
            <Skeleton shape="line" class="h-3 w-16" />
            <Loading variant="text" size="xs" label="Nested standard" :announce="false" />
            <Loading size="xs" :announce="false" />
          </div>
        </section>
      </div>
    `,
  }),
})

VisualContinuity.test('shares one reduced-motion pulse and keeps standard motion per modality', async ({ canvasElement }) => {
  const motion = (selector: string) => {
    const region = canvasElement.querySelector<HTMLElement>(selector)
    const skeleton = region?.querySelector<HTMLElement>('[data-ui-skeleton]')
    const text = region?.querySelector<HTMLElement>('.ui-loading-text')
    const ring = region?.querySelector<SVGElement>('.ui-loading-ring')
    if (!skeleton || !text || !ring)
      throw new Error(`Visual continuity preview did not render ${selector}`)
    return { skeleton, text, ring }
  }

  const standard = motion('[data-loading-motion="standard"]')
  await expect(getComputedStyle(standard.skeleton).animationName).toBe('skeleton')
  await expect(getComputedStyle(standard.text).animationName).toBe('skeleton')
  await expect(getComputedStyle(standard.ring).animationName).toBe('ui-loading-spin')
  await expect(getComputedStyle(standard.skeleton).backgroundImage).toContain('linear-gradient')
  await expect(getComputedStyle(standard.text).color).toBe('rgba(0, 0, 0, 0)')

  const reduced = motion('[data-loading-motion="reduce"]')
  for (const element of [reduced.skeleton, reduced.ring])
    await expect(getComputedStyle(element).animationName).toBe('ui-loading-pulse')
  await expect(getComputedStyle(reduced.text).animationName).toBe('ui-loading-text-pulse')
  await expect(getComputedStyle(reduced.skeleton).backgroundImage).toBe('none')
  await expect(getComputedStyle(reduced.text).backgroundImage).toBe('none')
  await expect(getComputedStyle(reduced.text).color).not.toBe('rgba(0, 0, 0, 0)')

  const nested = motion('[data-loading-nested-standard]')
  await expect(getComputedStyle(nested.skeleton).animationName).toBe('skeleton')
  await expect(getComputedStyle(nested.text).animationName).toBe('skeleton')
  await expect(getComputedStyle(nested.ring).animationName).toBe('ui-loading-spin')
})
