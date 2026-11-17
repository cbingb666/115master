import type { XPlayerProps } from '@/components/XPlayer/types'
import { ActionMenu, Button } from '@115master/ui'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { getCurrentInstance, ref, shallowReactive, shallowRef } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import ControlHeader from '@/components/XPlayer/components/Controls/ControlHeader'
import Controls from '@/components/XPlayer/components/Controls/index'
import PlayerControlSurface from '@/components/XPlayer/components/Controls/PlayerControlSurface'
import { usePlayerProvide } from '@/components/XPlayer/hooks/usePlayerProvide'
import { I, Icon } from '@/icons'
import BackButton from '@/pages/video/components/BackButton'
import preview from '../../../../../.storybook/preview'
import HeaderTags from './HeaderTags'
import HeaderInfo from './index'

const fileInfo = {
  isLoading: false,
  isReady: true,
  state: { file_name: 'Test-0-120s.mp4', file_size: 2222981, pick_code: 'video' },
} as unknown as InstanceType<typeof HeaderInfo>['$props']['fileInfo']

const playlist = {
  state: {
    path: [{ cid: '1', name: 'Test Video' }],
    data: Array.from({ length: 4 }, (_, index) => ({
      pc: index === 3 ? 'video' : `video-${index}`,
      fl: [{ id: '1', name: 'test', color: '' }],
    })),
  },
} as unknown as InstanceType<typeof HeaderInfo>['$props']['playlist']

const backgrounds = {
  bright: 'bg-linear-to-br from-red-600 via-cyan-400 to-fuchsia-600',
  white: 'bg-white',
  dark: 'bg-black',
}

const meta = preview.type<{ args: { narrow: boolean, background: keyof typeof backgrounds, allActions: boolean } }>().meta({
  title: 'App/VideoHeaderInfo',
  component: HeaderInfo,
  tags: ['autodocs', 'test'],
  args: { narrow: false, background: 'bright', allActions: false, fileInfo, playlist },
  parameters: {
    controls: { disable: true },
    docs: { description: { component: '播放器头部的文件名、大小与所在目录；长名称自动省略，目录可直接打开。' } },
  },
})

export const Bright = meta.story({
  name: '亮画面信息层级',
  render: args => ({
    components: { ActionMenu, BackButton, Button, ControlHeader, Controls, HeaderInfo, HeaderTags, Icon, PlayerControlSurface },
    setup() {
      const router = createRouter({
        history: createMemoryHistory(),
        routes: [
          { path: '/', component: { render: () => null } },
          { path: '/drive/:cid?', name: 'drive', component: { render: () => null } },
        ],
      })
      getCurrentInstance()?.appContext.app.use(router)
      const root = shallowRef<HTMLDivElement | null>(null)
      const props = shallowReactive<XPlayerProps>({
        sources: ref([]),
        subtitles: ref([{ id: 'caption', label: '简体中文.srt', srclang: 'zh', kind: 'subtitles', format: 'srt', raw: new Blob([]) }]),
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
      const renamed = ref(false)
      const starred = ref(false)
      const editingTags = ref(false)
      const headerActions = [
        { label: '搜索', icon: I.SEARCH },
        { label: '磁力下载', icon: I.ADD_LINK },
        { label: '离线任务', icon: I.LINK },
        { label: '上传任务', icon: I.UPLOAD },
        { label: 'IINA 播放', icon: I.PLAY },
        { label: '播放列表', icon: I.PLAYLIST },
      ]
      return { args, root, I, renamed, starred, editingTags, ctx, backgrounds, headerActions }
    },
    template: `
      <section ref="root" aria-label="播放器头部" :class="[args.narrow ? 'w-96' : 'w-[960px]', backgrounds[args.background]]" class="relative h-72 max-w-full overflow-hidden">
        <Controls>
          <ControlHeader>
            <template #leading><BackButton cid="1" /></template>
            <template #left><HeaderInfo :file-info="args.fileInfo" :playlist="args.playlist" can-rename can-star :starred="starred" :menu-open="ctx.contextMenu.visible.value" @rename="renamed = true" @star="starred = !starred" @more="ctx.contextMenu.openAt" /></template>
            <template #details><HeaderTags :file-info="args.fileInfo" :playlist="args.playlist" can-edit @edit="editingTags = true" /></template>
            <template #right>
              <div class="flex items-center gap-2">
                <PlayerControlSurface v-for="action in (args.allActions ? headerActions : headerActions.slice(-1))" :key="action.label">
                  <Button variant="ghost" shape="circle" :aria-label="action.label" :title="action.label">
                    <Icon :name="action.icon" aria-hidden="true" />
                  </Button>
                </PlayerControlSurface>
              </div>
            </template>
          </ControlHeader>
        </Controls>
        <ActionMenu :open="ctx.contextMenu.visible.value" :position="ctx.contextMenu.position.value" :groups="ctx.contextMenu.groups.value" aria-label="播放器操作" @update:open="ctx.contextMenu.visible.value = $event" />
        <output aria-label="标签操作结果" class="absolute bottom-12 left-4 text-white">{{ editingTags ? '已请求打标签' : '未编辑标签' }}</output>
        <output aria-label="重命名结果" class="absolute bottom-4 left-4 rounded bg-black/80 px-2 py-1 text-white">{{ renamed ? '已请求重命名' : '未重命名' }}</output>
      </section>
    `,
  }),
})

export const White = Bright.extend({
  name: '纯白画面可读性',
  args: { background: 'white' },
})

export const Dark = Bright.extend({
  name: '暗画面可读性',
  args: { background: 'dark' },
})

export const AllActions = Bright.extend({
  name: '完整按钮组靠右',
  args: { allActions: true },
})

export const Narrow = White.extend({
  name: '窄屏长文件名',
  args: {
    narrow: true,
    fileInfo: {
      ...fileInfo,
      state: { ...fileInfo.state, file_name: 'Test-0-120s-海边日落与城市漫步-原始素材.mp4' },
    },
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
      <div data-theme="dark" class="space-y-8 bg-neutral p-4">
        <section v-for="width in ['w-[960px]', 'w-[480px]']" :key="width" :class="width" aria-label="头部加载布局">
          <div v-for="state in ['loading', 'ready']" :key="state" class="flex items-center justify-between gap-3 p-6">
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
      const path = ['视频收藏与归档目录中的超长文件夹名称以及按拍摄日期整理的原始素材', '2026 年旅行原始素材', '海边日落与城市漫步'].map((name, index) => ({ cid: String(index + 1), name }))
      const playlists = [path, [path[0]]].map(path => ({ state: { path, data: [] } } as unknown as InstanceType<typeof HeaderInfo>['$props']['playlist']))
      return { file, playlists }
    },
    template: `
      <div data-theme="dark" class="space-y-6 bg-neutral p-6">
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

Bright.test('双击播放器文件名触发重命名', async ({ canvasElement }) => {
  const { page } = await import('vitest/browser')
  const canvas = within(canvasElement)
  await page.elementLocator(canvas.getByRole('heading', { name: '(4/4)TEST-0-120S.MP4' })).dblClick()
  await waitFor(() => expect(canvas.getByLabelText('重命名结果')).toHaveTextContent('已请求重命名'))
})

Bright.test('shows the whole information background only while hovered', async ({ canvasElement }) => {
  const { page } = await import('vitest/browser')
  const canvas = within(canvasElement)
  const info = canvas.getByRole('heading').closest<HTMLElement>('[data-app-player-header-info]')!
  const outside = canvas.getByLabelText('标签操作结果')
  await page.elementLocator(outside).hover()
  await expect(getComputedStyle(info).backgroundColor).toBe('rgba(0, 0, 0, 0)')

  await page.elementLocator(canvas.getByRole('navigation', { name: '目录' }).querySelector('a')!).hover()
  await expect(getComputedStyle(info).backgroundColor).not.toBe('rgba(0, 0, 0, 0)')
  await expect(getComputedStyle(info).backgroundColor).not.toBe('rgb(0, 0, 0)')

  const more = canvas.getByRole('button', { name: '更多文件操作' }).getBoundingClientRect()
  await expect(info.getBoundingClientRect().right - more.right).toBeCloseTo(Number.parseFloat(getComputedStyle(info).paddingRight), 0)
  const colorProbe = document.createElement('canvas').getContext('2d')!
  colorProbe.fillStyle = getComputedStyle(info).backgroundColor
  colorProbe.fillRect(0, 0, 1, 1)
  const [red, green, blue, alpha] = colorProbe.getImageData(0, 0, 1, 1).data
  const theme = info.closest('[data-theme]')?.getAttribute('data-theme')
  if (theme === 'light')
    await expect(Math.min(red!, green!, blue!)).toBeGreaterThan(230)
  else
    await expect(Math.max(red!, green!, blue!)).toBeLessThan(64)
  for (const element of [canvas.getByRole('heading'), canvas.getByRole('button', { name: '返回' }), canvas.getByRole('button', { name: '更多文件操作' }), canvas.getByRole('button', { name: '编辑标签：test' }).firstElementChild!, canvas.getByTitle('简体中文.srt')])
    await waitFor(() => expect(getComputedStyle(element).color).toBe(getComputedStyle(info).color))
  await expect(alpha).toBeGreaterThanOrEqual(153)
  await expect(alpha).toBeLessThan(255)

  await page.elementLocator(canvas.getByRole('button', { name: '返回' })).hover()
  await expect(getComputedStyle(info).backgroundColor).not.toBe('rgba(0, 0, 0, 0)')

  await page.elementLocator(outside).hover()
  await expect(getComputedStyle(info).backgroundColor).toBe('rgba(0, 0, 0, 0)')
})

Bright.test('toggles the star and opens the menu and tag editing from the header', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const star = canvas.getByRole('button', { name: '星标' })
  await userEvent.click(star)
  await expect(star).toHaveAttribute('aria-pressed', 'true')
  await userEvent.click(star)
  await expect(star).toHaveAttribute('aria-pressed', 'false')
  await userEvent.click(canvas.getByRole('button', { name: '编辑标签：test' }))
  await expect(canvas.getByLabelText('标签操作结果')).toHaveTextContent('已请求打标签')
  const more = canvas.getByRole('button', { name: '更多文件操作' })
  await more.focus()
  await userEvent.keyboard('{Enter}')
  const menu = await within(document.body).findByRole('menu', { name: '播放器操作' })
  await waitFor(() => expect(menu).toBeVisible())
  await expect(within(menu).getByRole('menuitem', { name: /^播放信息/ })).toBeVisible()
  await expect(more).toHaveAttribute('aria-expanded', 'true')
  await expect(menu.getBoundingClientRect().top).toBeGreaterThanOrEqual(more.getBoundingClientRect().bottom - 1)
  await userEvent.keyboard('{Escape}')
  await waitFor(() => expect(more).toHaveFocus())
})

Narrow.test('keeps the title, size, star and menu inside the header', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const header = canvas.getByLabelText('播放器头部').getBoundingClientRect()
  const title = canvas.getByRole('heading').getBoundingClientRect()
  const info = canvasElement.querySelector<HTMLElement>('[data-app-player-header-info]')!
  const back = canvas.getByRole('button', { name: '返回' })
  await expect(info.contains(back)).toBe(true)
  await expect(back.getBoundingClientRect().right).toBeLessThan(title.left)
  const star = canvas.getByRole('button', { name: '星标' }).getBoundingClientRect()
  const size = canvas.getByText('2.12 MB').getBoundingClientRect()
  const more = canvas.getByRole('button', { name: '更多文件操作' }).getBoundingClientRect()
  await expect(title.right).toBeLessThanOrEqual(size.left)
  await expect(size.right).toBeLessThanOrEqual(star.left)
  await expect(star.right).toBeLessThanOrEqual(more.left)
  await expect(more.right).toBeLessThanOrEqual(header.right)
  await expect(canvas.queryByRole('img', { name: '目录' })).not.toBeInTheDocument()
  await expect(canvas.queryByRole('img', { name: '标签' })).not.toBeInTheDocument()
})

async function expectHeaderAlignment(canvasElement: HTMLElement) {
  const canvas = within(canvasElement)
  const title = canvas.getByRole('heading').getBoundingClientRect()
  for (const label of ['返回', '播放列表', '星标', '更多文件操作']) {
    const button = canvas.getByRole('button', { name: label }).getBoundingClientRect()
    await expect(Math.abs(button.top + button.height / 2 - title.top - title.height / 2)).toBeLessThanOrEqual(1)
  }
  const path = canvas.getByRole('navigation', { name: '目录' }).getBoundingClientRect()
  const tags = canvas.getByRole('group', { name: '文件标签' }).getBoundingClientRect()
  const subtitle = canvas.getByRole('group', { name: '当前字幕' }).getBoundingClientRect()
  for (const row of [path, tags, subtitle])
    await expect(row.left).toBeCloseTo(title.left, 0)
  const actions = canvas.getByRole('group', { name: '播放器快捷操作' })
  const row = actions.parentElement!
  const rightEdge = row.getBoundingClientRect().right - Number.parseFloat(getComputedStyle(row).paddingRight)
  await expect(actions.getBoundingClientRect().right).toBeCloseTo(rightEdge, 0)
}

Bright.test('aligns the title, return button and header actions', async ({ canvasElement }) => {
  await expectHeaderAlignment(canvasElement)
})

Narrow.test('keeps header controls aligned on narrow screens', async ({ canvasElement }) => {
  await expectHeaderAlignment(canvasElement)
})

AllActions.test('pins the complete action group to the right while keeping the information background compact', async ({ canvasElement }) => {
  await expectHeaderAlignment(canvasElement)
  const canvas = within(canvasElement)
  const info = canvasElement.querySelector<HTMLElement>('[data-app-player-header-info]')!
  const search = canvas.getByRole('button', { name: '搜索' }).getBoundingClientRect()
  await expect(info.getBoundingClientRect().right).toBeLessThan(search.left)
  for (const label of ['磁力下载', '离线任务', '上传任务', 'IINA 播放'])
    await expect(canvas.getByRole('button', { name: label })).toBeVisible()
})
