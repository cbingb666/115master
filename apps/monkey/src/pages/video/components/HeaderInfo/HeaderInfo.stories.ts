import { expect } from 'storybook/test'
import preview from '../../../../../.storybook/preview'
import HeaderInfo from './index.vue'

const meta = preview.meta({
  title: 'App/VideoHeaderInfo',
  component: HeaderInfo,
  tags: ['autodocs', 'test'],
  parameters: {
    controls: { disable: true },
    docs: { description: { component: '播放器头部文件信息；加载占位应与文件标题对齐，并为两侧操作保留空间。' } },
  },
})

export const Loading = meta.story({
  name: '加载布局',
  render: () => ({
    components: { HeaderInfo },
    setup() {
      const ready = {
        isLoading: false,
        isReady: true,
        state: { file_name: 'Video.mp4', file_size: 1024, pick_code: 'video' },
      } as unknown as InstanceType<typeof HeaderInfo>['$props']['fileInfo']
      const playlist = { state: { path: [], data: [] } } as unknown as InstanceType<typeof HeaderInfo>['$props']['playlist']
      return { ready, playlist, loading: { ...ready, isLoading: true, isReady: false } }
    },
    template: `
      <div class="space-y-8 bg-neutral p-4">
        <section v-for="width in ['w-[960px]', 'w-[480px]']" :key="width" :class="width" aria-label="头部加载布局">
          <div v-for="state in ['loading', 'ready']" :key="state" class="flex items-start justify-between gap-3 p-6">
            <button class="h-11 w-12 shrink-0" aria-label="返回">←</button>
            <HeaderInfo :data-app-header-state="state" :file-info="state === 'loading' ? loading : ready" :playlist="playlist" />
            <button class="h-11 w-40 shrink-0" aria-label="播放列表">播放列表</button>
          </div>
        </section>
      </div>
    `,
  }),
})

Loading.test('keeps loading information aligned and clear of header actions', async ({ canvasElement }) => {
  for (const section of canvasElement.querySelectorAll('section')) {
    const loading = section.querySelector<HTMLElement>('[data-app-header-state="loading"]')!
    const ready = section.querySelector<HTMLElement>('[data-app-header-state="ready"]')!
    const actions = loading.nextElementSibling!
    const skeleton = loading.querySelector<HTMLElement>('[data-app-video-title-skeleton]')!.getBoundingClientRect()
    const back = section.querySelector<HTMLButtonElement>('[aria-label="返回"]')!.getBoundingClientRect()
    await expect(Math.abs(skeleton.top + skeleton.height / 2 - back.top - back.height / 2)).toBeLessThanOrEqual(1)
    await expect(loading.getBoundingClientRect().left).toBe(ready.getBoundingClientRect().left)
    await expect(loading.getBoundingClientRect().right).toBeLessThanOrEqual(actions.getBoundingClientRect().left)
    await expect(loading.scrollWidth).toBeLessThanOrEqual(loading.clientWidth)
    await expect(actions.getBoundingClientRect().right).toBeLessThanOrEqual(section.getBoundingClientRect().right)
  }
})
