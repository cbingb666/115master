import { Button, Pill } from '@115master/ui'
import preview from '../../.storybook/preview'

const meta = preview.meta({
  title: 'Foundations/Surface',
  parameters: {
    controls: { disable: true },
    docs: {
      description: {
        component:
          '这些样式设置背景、文字颜色、边框和阴影。canvas 使用页面底色，panel 用于任务面板，floating 用于菜单和提示，overlay 固定使用深色背景和浅色文字。',
      },
    },
  },
  tags: ['autodocs', 'test'],
})

export const Materials = meta.story({
  name: '表面场景',
  render: () => ({
    components: { Button, Pill },
    template: `
      <main class="min-h-screen bg-base-100 p-8 text-base-content max-md:p-4">
        <div class="mx-auto grid max-w-6xl gap-6">
          <header class="grid gap-3 rounded-xl bg-base-200 p-6">
            <p class="m-0 text-xs font-bold uppercase tracking-wider ui-text-muted">Foundations · Surface</p>
            <h1 class="m-0 text-3xl">Opaque surfaces by context</h1>
            <p class="m-0">背景不透明，下方内容不会透出来。</p>
          </header>

          <section aria-label="Surface materials" class="grid gap-6 md:grid-cols-2">
            <article class="ui-surface-canvas grid content-start gap-4 rounded-2xl p-6">
              <h2 class="m-0 text-xl font-semibold">Content canvas</h2>
              <p class="m-0">需要页面底色的场景使用 base-100 背景。</p>
              <div class="rounded-xl bg-base-200 p-4">Grouped content or navigation</div>
            </article>

            <article class="ui-surface-panel grid content-start gap-4 rounded-2xl p-6">
              <h2 class="m-0 text-xl font-semibold">Task panel</h2>
              <p class="m-0">Dialog 和 Drawer 默认使用此背景，侧边栏或次级底板使用 --ui-surface-subtle-bg。</p>
              <div class="flex items-center justify-between gap-3 rounded-xl bg-(--ui-surface-subtle-bg) p-4">
                <span>Sidebar or subtle region</span>
                <Pill variant="soft">Ready</Pill>
              </div>
              <div class="flex justify-end gap-2">
                <Button variant="ghost">Cancel</Button>
                <Button color="primary">Apply</Button>
              </div>
            </article>

            <article class="ui-surface-floating grid content-start gap-4 rounded-xl p-6">
              <h2 class="m-0 text-xl font-semibold">Floating actions</h2>
              <p class="m-0">菜单、提示和浮动工具栏使用此样式。</p>
              <div class="flex flex-wrap items-center gap-3">
                <Pill variant="soft">3 selected</Pill>
                <Button variant="ghost">More actions</Button>
              </div>
            </article>

            <article class="ui-surface-overlay grid content-start gap-3 rounded-xl p-6">
              <h2 class="m-0 text-xl font-semibold">Media overlay</h2>
              <p class="m-0">背景固定为不透明深色，文字固定为浅色。</p>
            </article>
          </section>
        </div>
      </main>
    `,
  }),
})

export const Contrast = meta.story({
  name: '极端背景对比',
  render: () => ({
    template: `
      <main class="min-h-screen bg-base-100 p-8 text-base-content max-md:p-4">
        <div class="mx-auto grid max-w-6xl gap-6">
          <header class="grid gap-3 rounded-xl bg-base-200 p-6">
            <h1 class="m-0 text-3xl">Floating surface on dark and light backgrounds</h1>
            <p class="m-0">两块背景上的浮层使用相同底色。</p>
          </header>

          <section aria-label="Floating surface background extremes" class="relative grid min-h-80 overflow-hidden rounded-xl sm:grid-cols-2">
            <div class="bg-black p-6 text-sm font-semibold text-white">Deep backdrop</div>
            <div class="bg-white p-6 text-right text-sm font-semibold text-black">Light backdrop</div>
            <article class="ui-surface-floating absolute inset-x-6 top-1/2 grid -translate-y-1/2 gap-4 rounded-xl p-6 sm:grid-cols-2">
              <div>
                <h2 class="m-0 text-xl font-semibold">Over deep content</h2>
                <p class="mb-0">The floating surface uses the theme's panel background.</p>
              </div>
              <div>
                <h2 class="m-0 text-xl font-semibold">Over light content</h2>
                <p class="mb-0">Changing the backdrop does not change the floating surface's background.</p>
              </div>
            </article>
          </section>
        </div>
      </main>
    `,
  }),
})
