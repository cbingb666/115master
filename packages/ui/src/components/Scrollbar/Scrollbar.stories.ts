import type { ScrollbarSize } from '@115master/ui'
import { scrollbar } from '@115master/ui'
import { expect, waitFor, within } from 'storybook/test'
import { ref } from 'vue'
import preview from '../../../.storybook/preview'

const sizes = ['xs', 'sm', 'md', 'lg', 'xl'] as const satisfies readonly ScrollbarSize[]

const meta = preview.type<{
  args: {
    size: ScrollbarSize
    rendering: NonNullable<Parameters<typeof scrollbar>[1]>
  }
}>().meta({
  title: 'UI/Scrollbar',
  args: {
    size: 'md',
    rendering: 'styled',
  },
  argTypes: {
    rendering: {
      control: 'inline-radio',
      options: ['styled', 'native'],
      description: '回退到浏览器滚动条时，native 使用标准 CSS 交由浏览器决定轨道尺寸。',
    },
    size: {
      control: 'inline-radio',
      options: sizes,
      description: '覆盖式滚动条的厚度。',
    },
  },
  render: args => ({
    setup: () => ({ args, scrollbar }),
    template: `
      <main aria-label="Default Scrollbar" class="p-6">
        <div
          :class="scrollbar(args.size, args.rendering)"
          aria-label="Scrollable items"
          class="h-56 max-w-md overflow-y-scroll rounded-box border border-base-content/15 bg-base-200 p-4"
          role="region"
          tabindex="0"
        >
          <ol class="grid gap-3">
            <li
              v-for="item in 12"
              :key="item"
              class="rounded-field bg-base-100 px-4 py-3"
            >
              Item {{ item }}
            </li>
          </ol>
        </div>
      </main>
    `,
  }),
  parameters: {
    docs: {
      description: {
        component:
          '覆盖式滚动条在悬停或滚动时显示。滑块可拖动，内容保留浏览器原生滚动行为和完整的可用尺寸。',
      },
    },
  },
  tags: ['autodocs', 'test'],
})

export const Default = meta.story({
  name: '默认',
})

export const Native = Default.extend({
  name: '原生回退样式',
  args: { rendering: 'native' },
})

export const Sizes = meta.story({
  name: '尺寸',
  parameters: {
    controls: { disable: true },
  },
  render: () => ({
    setup: () => ({ scrollbar, sizes }),
    template: `
      <main aria-label="Scrollbar sizes" class="grid gap-5 p-6 sm:grid-cols-2 xl:grid-cols-5">
        <article v-for="size in sizes" :key="size" class="grid gap-2">
          <h2 class="text-sm font-semibold uppercase">{{ size }}</h2>
          <div
            :class="scrollbar(size)"
            :aria-label="size + ' scrollbar'"
            class="h-44 overflow-y-scroll rounded-box border border-base-content/15 bg-base-200 p-3"
            role="region"
            tabindex="0"
          >
            <ol class="grid gap-2">
              <li
                v-for="item in 10"
                :key="item"
                class="rounded-field bg-base-100 px-3 py-2"
              >
                Item {{ item }}
              </li>
            </ol>
          </div>
        </article>
      </main>
    `,
  }),
})

export const OverflowAxes = meta.story({
  name: '滚动轴',
  parameters: {
    controls: { disable: true },
  },
  render: () => ({
    setup: () => ({ scrollbar }),
    template: `
      <main aria-label="Scrollbar overflow axes" class="grid gap-6 p-6 md:grid-cols-2">
        <article class="grid gap-2">
          <h2 class="text-sm font-semibold">Vertical overflow</h2>
          <div
            :class="scrollbar()"
            aria-label="Vertical scrolling"
            class="h-52 overflow-y-scroll rounded-box border border-base-content/15 bg-base-200 p-3"
            role="region"
            tabindex="0"
          >
            <ol class="grid gap-2">
              <li
                v-for="item in 12"
                :key="item"
                class="rounded-field bg-base-100 px-3 py-2"
              >
                Row {{ item }}
              </li>
            </ol>
          </div>
        </article>

        <article class="grid gap-2">
          <h2 class="text-sm font-semibold">Horizontal overflow</h2>
          <div
            :class="scrollbar()"
            aria-label="Horizontal scrolling"
            class="h-52 overflow-x-scroll rounded-box border border-base-content/15 bg-base-200 p-3"
            role="region"
            tabindex="0"
          >
            <ol class="flex w-max gap-3">
              <li
                v-for="item in 8"
                :key="item"
                class="grid h-40 w-36 place-items-center rounded-field bg-base-100 px-3 py-2"
              >
                Column {{ item }}
              </li>
            </ol>
          </div>
        </article>
      </main>
    `,
  }),
})

OverflowAxes.test('covers the content without reducing the scroll viewport on either axis', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const vertical = canvas.getByRole('region', { name: 'Vertical scrolling' })
  const horizontal = canvas.getByRole('region', { name: 'Horizontal scrolling' })

  await expect(vertical.clientWidth).toBe(vertical.offsetWidth - 2)
  await expect(horizontal.clientHeight).toBe(horizontal.offsetHeight - 2)

  for (const [scroller, axis] of [[vertical, 'y'], [horizontal, 'x']] as const) {
    scroller.focus({ preventScroll: true })
    const thumb = scroller.ownerDocument.querySelector(`[data-ui-scrollbar-track="${axis}"] > div`)
    await expect(thumb).toBeVisible()
    const position = axis === 'y' ? 'top' : 'left'
    const start = thumb?.getBoundingClientRect()[position] ?? 0
    scroller.scrollTo({ left: scroller.scrollWidth, top: scroller.scrollHeight, behavior: 'instant' })
    await waitFor(() => expect(thumb?.getBoundingClientRect()[position]).toBeGreaterThan(start))
  }
})

export const ApplicationScope = meta.story({
  name: '应用范围',
  parameters: {
    controls: { disable: true },
  },
  render: () => ({
    setup: () => ({ scrollbar }),
    template: `
      <main aria-label="Scrollbar application scope" class="grid gap-6 p-6 md:grid-cols-2">
        <article class="grid gap-2">
          <h2 class="text-sm font-semibold">Single container</h2>
          <div
            :class="scrollbar()"
            aria-label="Directly styled scrolling"
            class="h-52 overflow-y-scroll rounded-box border border-base-content/15 bg-base-200 p-3"
            role="region"
            tabindex="0"
          >
            <ol class="grid gap-2">
              <li
                v-for="item in 10"
                :key="item"
                class="rounded-field bg-base-100 px-3 py-2"
              >
                Item {{ item }}
              </li>
            </ol>
          </div>
        </article>

        <article :class="scrollbar()" class="grid gap-2">
          <h2 class="text-sm font-semibold">Shared root</h2>
          <div
            aria-label="Inherited scrolling"
            class="h-52 overflow-y-scroll rounded-box border border-base-content/15 bg-base-200 p-3"
            role="region"
            tabindex="0"
          >
            <ol class="grid gap-2">
              <li
                v-for="item in 10"
                :key="item"
                class="rounded-field bg-base-100 px-3 py-2"
              >
                Item {{ item }}
              </li>
            </ol>
          </div>
        </article>
      </main>
    `,
  }),
})

export const TrackInsets = meta.story({
  name: '轨道内缩',
  parameters: {
    controls: { disable: true },
  },
  render: () => ({
    setup: () => ({ scrollbar }),
    template: `
      <main aria-label="Scrollbar track insets" class="grid gap-6 p-6 md:grid-cols-2">
        <article class="grid gap-2">
          <h2 class="text-sm font-semibold">Default inset</h2>
          <div
            :class="scrollbar()"
            aria-label="Default track inset"
            class="h-56 overflow-y-scroll rounded-box border border-base-content/15 bg-base-200 p-3"
            role="region"
            tabindex="0"
          >
            <ol class="grid gap-2">
              <li
                v-for="item in 12"
                :key="item"
                class="rounded-field bg-base-100 px-3 py-2"
              >
                Item {{ item }}
              </li>
            </ol>
          </div>
        </article>

        <article class="grid gap-2">
          <h2 class="text-sm font-semibold">Floating header and footer</h2>
          <div class="relative h-56 overflow-hidden rounded-box border border-base-content/15 bg-base-200">
            <div
              :class="scrollbar()"
              aria-label="Scrolling below floating content"
              class="absolute inset-0 overflow-y-scroll px-3 py-16"
              role="region"
              style="--ui-scrollbar-track-inset-start: 4rem; --ui-scrollbar-track-inset-end: 4rem"
              tabindex="0"
            >
              <ol class="grid gap-2">
                <li
                  v-for="item in 12"
                  :key="item"
                  class="rounded-field bg-base-100 px-3 py-2"
                >
                  Item {{ item }}
                </li>
              </ol>
            </div>
            <div
              aria-hidden="true"
              class="pointer-events-none absolute inset-x-0 top-0 flex h-14 items-center border-b border-base-content/10 bg-base-100/95 px-4 font-semibold"
            >
              Floating header
            </div>
            <div
              aria-hidden="true"
              class="pointer-events-none absolute inset-x-0 bottom-0 flex h-14 items-center border-t border-base-content/10 bg-base-100/95 px-4 text-sm"
            >
              Floating footer
            </div>
          </div>
        </article>
      </main>
    `,
  }),
})

TrackInsets.test('keeps compact track ends and clears floating controls', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const regular = canvas.getByRole('region', { name: 'Default track inset' })
  const floating = canvas.getByRole('region', { name: 'Scrolling below floating content' })

  await expect(regular.scrollHeight).toBeGreaterThan(regular.clientHeight)
  for (const [scroller, inset] of [[regular, 8], [floating, 64]] as const) {
    scroller.focus({ preventScroll: true })
    const track = scroller.ownerDocument.querySelector('[data-ui-scrollbar-track="y"]')
    await expect(track).toBeVisible()
    const rect = scroller.getBoundingClientRect()
    const bounds = track?.getBoundingClientRect()
    await expect(bounds?.top).toBeCloseTo(rect.top + scroller.clientTop + inset)
    await expect(bounds?.bottom).toBeCloseTo(rect.top + scroller.clientTop + scroller.clientHeight - inset)
  }

  floating.scrollTop = floating.scrollHeight
  await expect(floating.scrollTop + floating.clientHeight).toBe(floating.scrollHeight)
})

export const CachedViews = meta.story({
  name: '缓存视图切换',
  parameters: {
    controls: { disable: true },
  },
  render: () => ({
    setup() {
      const active = ref<'a' | 'b'>('a')
      return { active, scrollbar }
    },
    template: `
      <main aria-label="Cached view switch" class="grid gap-4 p-6">
        <div class="flex gap-2">
          <button type="button" @click="active = 'a'">View A</button>
          <button type="button" @click="active = 'b'">View B</button>
        </div>
        <div class="relative h-56 max-w-md rounded-box border border-base-content/15 bg-base-200">
          <div class="absolute inset-0" :style="{ contentVisibility: active === 'a' ? 'visible' : 'hidden' }">
            <div
              :class="scrollbar()"
              :inert="active !== 'a'"
              aria-label="View A scroller"
              class="absolute inset-0 overflow-y-auto p-3"
              role="region"
              tabindex="0"
            >
              <ol class="grid gap-2">
                <li v-for="item in 20" :key="item" class="rounded-field bg-base-100 px-3 py-2">
                  A-{{ item }}
                </li>
              </ol>
            </div>
          </div>
          <div class="absolute inset-0" :style="{ contentVisibility: active === 'b' ? 'visible' : 'hidden' }">
            <div
              :class="scrollbar()"
              :inert="active !== 'b'"
              aria-label="View B scroller"
              class="absolute inset-0 overflow-y-auto p-3"
              role="region"
              tabindex="0"
            >
              <ol class="grid gap-2">
                <li v-for="item in 20" :key="item" class="rounded-field bg-base-100 px-3 py-2">
                  B-{{ item }}
                </li>
              </ol>
            </div>
          </div>
        </div>
      </main>
    `,
  }),
})

CachedViews.test('tracks thumb position accurately after switching between content-visibility hidden views', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const viewA = canvas.getByRole('region', { name: 'View A scroller' })
  const viewB = canvas.getByRole('region', { name: 'View B scroller' })
  const toA = canvas.getByRole('button', { name: 'View A' })
  const toB = canvas.getByRole('button', { name: 'View B' })

  const assertThumbAtScroll = async (scroller: HTMLElement) => {
    await waitFor(() => {
      const track = scroller.ownerDocument.querySelector('[data-ui-scrollbar-track="y"]')
      const thumb = track?.querySelector('div')
      expect(track).toBeVisible()
      expect(thumb).toBeVisible()
      const trackRect = track!.getBoundingClientRect()
      const thumbRect = thumb!.getBoundingClientRect()
      const range = scroller.scrollHeight - scroller.clientHeight
      const expectedTop = trackRect.top + (scroller.scrollTop / range) * (trackRect.height - thumbRect.height)
      expect(thumbRect.top).toBeCloseTo(expectedTop, 0)
    })
  }

  viewA.scrollTo({ top: viewA.scrollHeight, behavior: 'instant' })
  viewA.focus({ preventScroll: true })
  await assertThumbAtScroll(viewA)

  toB.click()
  await waitFor(() => expect(viewB).not.toHaveAttribute('inert'))
  viewB.scrollTo({ top: Math.round((viewB.scrollHeight - viewB.clientHeight) / 2), behavior: 'instant' })
  viewB.focus({ preventScroll: true })
  await assertThumbAtScroll(viewB)

  toA.click()
  await waitFor(() => expect(viewA).not.toHaveAttribute('inert'))
  viewA.focus({ preventScroll: true })
  await assertThumbAtScroll(viewA)

  viewA.scrollTo({ top: Math.round((viewA.scrollHeight - viewA.clientHeight) / 3), behavior: 'instant' })
  await assertThumbAtScroll(viewA)
})
