import type { XPlayerProps } from '@/components/XPlayer/types'
import { expect, waitFor } from 'storybook/test'
import { ref, shallowReactive, shallowRef } from 'vue'
import ControlHeader from '@/components/XPlayer/components/Controls/ControlHeader.vue'
import { usePlayerProvide } from '@/components/XPlayer/hooks/usePlayerProvide'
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

export const Bright = meta.story({
  name: '亮画面信息层级',
  render: () => ({
    components: { ControlHeader, HeaderInfo },
    setup() {
      const root = shallowRef<HTMLDivElement | null>(null)
      const props = shallowReactive<XPlayerProps>({
        sources: ref([]),
        subtitles: ref([{ id: 'caption', label: 'SNOS-197', srclang: 'ja', kind: 'subtitles', format: 'srt', raw: new Blob([]) }]),
        subtitlesReady: ref(true),
        subtitlesLoading: ref(false),
        showPlaylist: false,
        volume: 60,
        muted: false,
        playbackRate: 1,
        autoLoadThumbnails: false,
        autoPlay: false,
        disabledHDR: false,
        thumbnailsSamplingInterval: 10,
        shortcutsPreference: { actionKeyBindings: {} },
        longPressPlaybackRate: 15,
        seekSeconds: 5,
        highSpeedSeekSeconds: 30,
        percentageSeek: 10,
      })
      const ctx = usePlayerProvide({ rootRef: root, playerElementRef: shallowRef(null) }, props, () => {})
      // 直接构造已选择字幕的初始状态，父 Canvas 不触发交互。
      ctx.subtitles.current.value = props.subtitles.value?.[0] ?? null
      const file = {
        isLoading: false,
        isReady: true,
        state: { file_name: '4K2.ME@SNOS-197.MP4', file_size: 6818260582, pick_code: 'video' },
      } as unknown as InstanceType<typeof HeaderInfo>['$props']['fileInfo']
      const playlist = {
        state: {
          path: [{ cid: '1', name: '2. 🇯🇵 - Japanese' }, { cid: '2', name: '楓ふうあ' }],
          data: Array.from({ length: 101 }, (_, index) => ({ pc: index === 1 ? 'video' : `video-${index}` })),
        },
      } as unknown as InstanceType<typeof HeaderInfo>['$props']['playlist']
      return { root, file, playlist }
    },
    template: `
      <section ref="root" aria-label="亮画面播放器头部" class="relative h-72 max-w-4xl overflow-hidden bg-[#d4d4d4]">
        <ControlHeader>
          <template #left><HeaderInfo :file-info="file" :playlist="playlist" /></template>
        </ControlHeader>
      </section>
    `,
  }),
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

export const Overflow = meta.story({
  name: '长目录自动缩略',
  render: () => ({
    components: { HeaderInfo },
    setup() {
      const file = {
        isLoading: false,
        isReady: true,
        state: { file_name: 'Video.mp4', file_size: 1024, pick_code: 'video' },
      } as unknown as InstanceType<typeof HeaderInfo>['$props']['fileInfo']
      const path = ['视频收藏与归档目录中的超长文件夹名称', '2026 年旅行原始素材', '海边日落与城市漫步'].map((name, index) => ({ cid: String(index + 1), name }))
      const playlists = [path, [path[0]]].map(path => ({ state: { path, data: [] } } as unknown as InstanceType<typeof HeaderInfo>['$props']['playlist']))
      return { file, playlists }
    },
    template: `
      <div class="space-y-6 bg-neutral p-6">
        <section v-for="width in ['w-[960px]', 'w-60']" :key="width" :class="width" aria-label="目录缩略布局" class="space-y-6">
          <div v-for="(playlist, index) in playlists" :key="index" class="grid grid-cols-[1.25rem_minmax(0,1fr)] [--x-player-header-columns:subgrid]">
            <HeaderInfo :file-info="file" :playlist="playlist" />
          </div>
        </section>
      </div>
    `,
  }),
})

Overflow.test('ellipsizes long directory names within the available width while preserving links', async ({ canvasElement }) => {
  const sections = canvasElement.querySelectorAll('section')
  for (const [index, section] of Array.from(sections).entries()) {
    for (const nav of section.querySelectorAll('nav')) {
      const links = Array.from(nav.querySelectorAll('a'))
      await waitFor(() => expect(nav.scrollWidth).toBeLessThanOrEqual(nav.clientWidth))
      for (const link of links) {
        await expect(link.getAttribute('href')).toMatch(/^#\/drive\/\d+$/)
        await expect(link).toHaveAttribute('title', link.textContent!.trim())
        await expect(link.getBoundingClientRect().left).toBeGreaterThanOrEqual(nav.getBoundingClientRect().left)
        await expect(link.getBoundingClientRect().right).toBeLessThanOrEqual(nav.getBoundingClientRect().right + 1)
      }
      await waitFor(() => {
        const clipped = links.some(link => Array.from(link.querySelectorAll('*')).some(element => element.scrollWidth > element.clientWidth))
        expect(clipped).toBe(index === 1)
      })
    }
  }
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
