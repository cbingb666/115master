import type { SkeletonProps, SkeletonShape } from '@115master/ui'
import { Skeleton } from '@115master/ui'
import { expect } from 'storybook/test'
import preview from '../../../.storybook/preview'

const shapes = ['line', 'block', 'circle'] as const satisfies readonly SkeletonShape[]

const meta = preview.meta({
  title: 'UI/Skeleton',
  component: Skeleton,
  args: {
    shape: 'block',
  } satisfies SkeletonProps,
  argTypes: {
    shape: { control: 'inline-radio', options: shapes },
  },
  render: args => ({
    components: { Skeleton },
    setup: () => ({ args }),
    template: '<div class="bg-base-100 p-6"><Skeleton v-bind="args" class="h-24 w-64" /></div>',
  }),
  parameters: {
    docs: {
      description: {
        component:
          'Skeleton 是装饰性的内容占位，在加载期间保持布局形状。调用方负责尺寸，并在外层区域声明 `aria-busy`。扫光使用共享的 `--ui-loading-*` 色调与节奏，在减少动画模式下仍然保留。需要静态占位时可显式使用 `animate-none`。',
      },
    },
  },
  tags: ['autodocs', 'test'],
})

export const Default = meta.story({
  name: '默认',
})

Default.test('moves only the sheen using transform', async ({ canvasElement }) => {
  const skeleton = canvasElement.querySelector<HTMLElement>('[data-ui-skeleton]')!
  const [sweep] = skeleton.getAnimations({ subtree: true })
  const [from, to] = (sweep.effect as KeyframeEffect).getKeyframes()

  await expect(getComputedStyle(skeleton).willChange).toBe('auto')
  await expect(getComputedStyle(skeleton).transitionDuration).toBe('0s')
  await expect(getComputedStyle(skeleton).overflow).toBe('clip')
  await expect(from.transform).toContain('-100%')
  await expect(to.transform).toContain('100%')
})

export const Shapes = meta.story({
  name: '形状',
  parameters: {
    controls: { disable: true },
  },
  render: () => ({
    components: { Skeleton },
    template: `
      <div class="flex flex-wrap items-center gap-6 bg-base-100 p-6">
        <Skeleton shape="line" class="h-3.5 w-40" />
        <Skeleton shape="block" class="h-20 w-32" />
        <Skeleton shape="block" class="size-10 animate-none rounded-md" data-custom-radius />
        <Skeleton shape="circle" class="size-12" />
      </div>
    `,
  }),
})

Shapes.test('applies shape radii while allowing caller radius utilities to override', async ({ canvasElement }) => {
  const line = canvasElement.querySelector<HTMLElement>('[data-shape="line"]')!
  const block = canvasElement.querySelector<HTMLElement>('[data-shape="block"]:not([data-custom-radius])')!
  const custom = canvasElement.querySelector<HTMLElement>('[data-custom-radius]')!

  await expect(getComputedStyle(line).display).toBe('block')
  await expect(getComputedStyle(line).borderTopLeftRadius).toBe('9999px')
  await expect(getComputedStyle(block).borderTopLeftRadius).toBe('8px')
  await expect(getComputedStyle(custom).borderTopLeftRadius).toBe('6px')
  await expect(custom.getAnimations({ subtree: true })).toHaveLength(0)
})

export const Composite = meta.story({
  name: '列表与卡片',
  parameters: {
    controls: { disable: true },
  },
  render: () => ({
    components: { Skeleton },
    template: `
      <div class="grid gap-6 bg-base-100 p-6 md:grid-cols-2">
        <ul aria-label="Loading list" aria-busy="true" class="m-0 grid list-none gap-4 p-0">
          <li v-for="row in 3" :key="row" class="flex items-center gap-3">
            <Skeleton shape="circle" class="size-10 shrink-0" />
            <div class="grid flex-1 gap-2">
              <Skeleton shape="line" class="h-3.5 w-3/5" />
              <Skeleton shape="line" class="h-3 w-2/5" />
            </div>
          </li>
        </ul>
        <article aria-label="Loading card" aria-busy="true" class="grid gap-3 rounded-box border border-base-300 p-4">
          <div class="relative aspect-video w-full">
            <Skeleton class="absolute inset-0" />
          </div>
          <Skeleton shape="line" class="h-4 w-4/5" />
          <Skeleton shape="line" class="h-3 w-1/2" />
        </article>
      </div>
    `,
  }),
})

Composite.test('keeps placeholders decorative inside busy regions', async ({ canvasElement }) => {
  const placeholders = [...canvasElement.querySelectorAll<HTMLElement>('[data-ui-skeleton]')]

  await expect(placeholders).toHaveLength(12)
  const cover = canvasElement.querySelector<HTMLElement>('article [data-shape="block"]')!
  await expect(getComputedStyle(cover).position).toBe('absolute')
  await expect(cover.clientWidth).toBe(cover.parentElement!.clientWidth)
  for (const placeholder of placeholders) {
    await expect(placeholder).toHaveAttribute('aria-hidden', 'true')
    await expect(placeholder.closest('[aria-busy="true"]')).not.toBeNull()
  }
})
