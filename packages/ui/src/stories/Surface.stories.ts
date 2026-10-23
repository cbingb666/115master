import { Button, Pill } from '@115master/ui'
import preview from '../../.storybook/preview'

const meta = preview.meta({
  title: 'Foundations/Surface',
  parameters: {
    controls: { disable: true },
    docs: {
      description: {
        component:
          '不透明表面统一承载底色、前景、轻边框与外阴影。panel 用于任务流程，floating 用于临时操作，overlay 为媒体场景保留稳定的深色白字。',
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
            <p class="m-0">表面独立于背后内容，内部使用普通控件建立操作层级。</p>
          </header>

          <section aria-label="Surface materials" class="grid gap-6 md:grid-cols-2">
            <article class="ui-surface-panel grid content-start gap-4 rounded-2xl p-6">
              <h2 class="m-0 text-xl font-semibold">Task panel</h2>
              <p class="m-0">Dialog、Drawer 与结构面板使用稳定的中性底色。</p>
              <div class="flex items-center justify-between gap-3 rounded-xl bg-base-200 p-4">
                <span>Supporting content</span>
                <Pill variant="soft">Ready</Pill>
              </div>
              <div class="flex justify-end gap-2">
                <Button variant="ghost">Cancel</Button>
                <Button color="primary">Apply</Button>
              </div>
            </article>

            <article class="ui-surface-floating grid content-start gap-4 rounded-xl p-6">
              <h2 class="m-0 text-xl font-semibold">Floating actions</h2>
              <p class="m-0">菜单、提示与浮动操作使用共享表面和清晰边界。</p>
              <div class="flex flex-wrap items-center gap-3">
                <Pill variant="soft">3 selected</Pill>
                <Button variant="ghost">More actions</Button>
              </div>
            </article>

            <article class="ui-surface-overlay grid gap-3 rounded-xl p-6 md:col-span-2">
              <h2 class="m-0 text-xl font-semibold">Media overlay</h2>
              <p class="m-0">媒体上方使用不透明深色与白字，避免画面改变内容的可读性。</p>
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
            <h1 class="m-0 text-3xl">A stable surface across backgrounds</h1>
            <p class="m-0">中性表面在深色与亮色背景上保持相同底色与对比。</p>
          </header>

          <section aria-label="Floating surface background extremes" class="relative grid min-h-80 overflow-hidden rounded-xl sm:grid-cols-2">
            <div class="bg-black p-6 text-sm font-semibold text-white">Deep backdrop</div>
            <div class="bg-white p-6 text-right text-sm font-semibold text-black">Light backdrop</div>
            <article class="ui-surface-floating absolute inset-x-6 top-1/2 grid -translate-y-1/2 gap-4 rounded-xl p-6 sm:grid-cols-2">
              <div>
                <h2 class="m-0 text-xl font-semibold">Over deep content</h2>
                <p class="mb-0">The surface remains distinct from the darkest backdrop.</p>
              </div>
              <div>
                <h2 class="m-0 text-xl font-semibold">Over light content</h2>
                <p class="mb-0">The same surface separates it from the lightest backdrop.</p>
              </div>
            </article>
          </section>
        </div>
      </main>
    `,
  }),
})
