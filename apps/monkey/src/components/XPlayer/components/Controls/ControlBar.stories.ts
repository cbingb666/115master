import type { PlayerContext } from '../../hooks/usePlayerProvide'
import type { VideoSource, XPlayerProps } from '../../types'
import { Drawer, PopupHost, useModal } from '@115master/ui'
import { createPinia } from 'pinia'
import { expect, fireEvent, userEvent, waitFor, within } from 'storybook/test'
import { getCurrentInstance, onScopeDispose, reactive, ref, shallowReactive, shallowRef } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import OfflineTaskButton from '@/components/OfflineTasks/OfflineTaskButton'
import UploadButton from '@/components/Uploads/UploadButton'
import { usePlayerPreferences } from '@/hooks/usePlayerPreferences'
import BackButton from '@/pages/video/components/BackButton'
import HeaderTags from '@/pages/video/components/HeaderInfo/HeaderTags'
import HeaderInfo from '@/pages/video/components/HeaderInfo/index'
import MagnetDownload from '@/pages/video/components/MagnetDownload'
import preview from '../../../../../.storybook/preview'
import { EVENTS } from '../../events'
import { PlayerCoreType } from '../../hooks/playerCore/types'
import { usePlayerProvide } from '../../hooks/usePlayerProvide'
import { DEFAULT_SUBTITLE_APPEARANCE } from '../../subtitleAppearance'
import PlayAnimation from '../PlayAnimation/index'
import PlayerViewport from '../PlayerViewport'
import Subtitle from '../Subtitle/index'
import ControlBar from './ControlBar'
import ControlHeader from './ControlHeader'
import ControlMask from './ControlMask'
import ImmersiveProgressBar from './ImmersiveProgressBar'
import Controls from './index'
import PlayerControlSurface from './PlayerControlSurface'

const onlineSubtitleTitles = [
  '山海之间.S01E02.2026.2160p.WEB-DL.简体中文与英文双语字幕.导演剪辑加长版.修订时间轴',
  'TheJourneyBeyondTheMountainsAndSeas2026S01E02ExtendedDirectorsCut2160pWEBRipHEVC10bitHDRDualAudioEnglishChineseSubtitlesFinalRevision',
  '34988241AA053A6EFD9E0F1E43B9EBB78192094E',
  '山海之间第二集关于归途与重逢的故事简体中文与英文双语字幕完整加长版本已校对人名地名并补充片尾对白适用于高帧率修复版本',
  '山海之间.S01E02.繁體中文',
  '山海之间.S01E02.English.SDH',
]

const meta = preview.type<{ args: { suspended: boolean, subtitles: boolean, qualities: boolean, subtitleState: 'ready' | 'loading' | 'failed' | 'partial', invalidSubtitle: boolean, remoteSubtitle: boolean, searchOverflow: boolean, searchSession: boolean, virtualMany: boolean, playlistDrawer: boolean, immersive: boolean, taskActions: boolean } }>().meta({
  title: 'UI/XPlayer/ControlBar',
  component: ControlBar,
  tags: ['autodocs', 'test'],
  args: { suspended: false, subtitles: false, qualities: false, subtitleState: 'ready', invalidSubtitle: false, remoteSubtitle: false, searchOverflow: false, searchSession: false, virtualMany: false, playlistDrawer: false, immersive: false, taskActions: false },
  parameters: {
    controls: { disable: true },
    docs: {
      description: {
        component: '播放器控制栏。字幕从更多菜单进入播放器侧栏，播放偏好位于菜单最后，其他设置在按钮上方切换；音量向上展开，窄屏时进度条独立一行。',
      },
    },
  },
  render: args => ({
    components: { BackButton, MagnetDownload, OfflineTaskButton, UploadButton, PlayerControlSurface, Drawer, HeaderInfo, HeaderTags, ControlBar, ControlHeader, ControlMask, Controls, PopupHost, PlayAnimation, PlayerViewport, Subtitle, ImmersiveProgressBar },
    setup() {
      const modal = useModal()
      const openedTask = ref('')
      const router = createRouter({
        history: createMemoryHistory(),
        routes: [
          { path: '/', component: { render: () => null } },
          { path: '/drive/:cid?', name: 'drive', component: { render: () => null } },
        ],
      })
      getCurrentInstance()?.appContext.app.use(router)
      if (args.taskActions)
        getCurrentInstance()?.appContext.app.use(createPinia())
      const file = {
        isLoading: false,
        isReady: true,
        state: { file_name: '示例视频.mp4', file_size: 6614249636, pick_code: 'video' },
      } as unknown as InstanceType<typeof HeaderInfo>['$props']['fileInfo']
      const playlist = {
        state: {
          path: [{ cid: '1', name: '视频' }, { cid: '2', name: '精选收藏' }],
          data: Array.from({ length: 184 }, (_, index) => ({
            pc: index === 0 ? 'video' : `video-${index}`,
            fl: [{ id: '1', name: '精选', color: '#f97316' }],
          })),
        },
      } as unknown as InstanceType<typeof HeaderInfo>['$props']['playlist']
      const root = shallowRef<HTMLDivElement | null>(null)
      const props = shallowReactive<XPlayerProps>({
        sources: ref<VideoSource[]>(args.qualities
          ? [
              { name: 'Ultra', url: '/example-ultra.mp4', type: 'auto', extension: 'mp4', quality: 2160, displayQuality: 'Ultra' },
              { name: '720P', url: '/example-720.mp4', type: 'auto', extension: 'mp4', quality: 720 },
            ]
          : []),
        subtitles: ref(args.subtitles
          ? [
              { id: 'zh', label: '简体中文', srclang: 'zh', kind: 'subtitles', format: 'srt', source: '本地', raw: new Blob(['1\n00:00:00,000 --> 00:00:01,000\n你好\n\n2\n00:01:08,500 --> 00:01:11,200\n点击此句跳转']) },
              { id: 'en', label: 'English', srclang: 'en', kind: 'subtitles', format: 'srt', source: '本地', raw: new Blob(['1\n00:00:00,000 --> 00:00:01,000\nHello\n\n2\n00:01:12,040 --> 00:01:14,600\nSeek to this line']) },
              ...Array.from({ length: args.virtualMany ? 300 : 6 }, (_, index) => ({ id: `sample-${index}`, label: index === 0 ? '34988241AA053A6EFD9E0F1E43B9EBB78192094E' : `示例字幕 ${index + 3}`, srclang: 'zh', kind: 'subtitles' as const, format: 'srt', source: 'Thunder', raw: new Blob(['1\n00:00:00,000 --> 00:00:01,000\n示例']) })),
            ]
          : []),
        subtitlesReady: ref(args.subtitleState !== 'loading'),
        subtitlesLoading: ref(args.subtitleState === 'loading'),
        subtitlesFailedSources: ref(['failed', 'partial'].includes(args.subtitleState) ? ['迅雷'] : []),
        onSubtitleRetry: async () => {
          props.subtitlesLoading.value = true
          await Promise.resolve()
          props.subtitlesFailedSources!.value = []
          props.subtitlesLoading.value = false
          props.subtitlesReady.value = true
        },
        subtitleSearchKeyword: args.searchOverflow ? '山海之间 第二集' : '示例视频',
        subtitleSearchKey: 'video',
        onSubtitleSearch: async (keyword, signal) => {
          if (args.virtualMany) {
            return { subtitles: Array.from({ length: 300 }, (_, index) => ({ id: `virtual-${index}`, label: `搜索字幕 ${index + 1}`, format: 'srt', source: 'Thunder', kind: 'subtitles' as const, srclang: 'zh', raw: new Blob(['1\n00:00:00,000 --> 00:00:02,000\n字幕台词']) })), failedSources: [] }
          }
          if (args.searchOverflow) {
            return {
              subtitles: onlineSubtitleTitles.map((label, index) => ({
                id: `online-${index}`,
                label,
                format: 'srt',
                source: index % 2 ? 'Subtitle Cat' : 'Thunder',
                kind: 'subtitles',
                srclang: 'zh-CN',
                raw: new Blob([`1\n00:00:00,000 --> 00:00:02,000\n第 ${index + 1} 份字幕的台词`]),
              })),
              failedSources: [],
            }
          }
          if (keyword === '等待') {
            await new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }))
          }
          if (keyword === '失败')
            throw new Error('unavailable')
          return {
            subtitles: keyword === '无结果' ? [] : [{ id: 'online', label: `${keyword}.简体中文`, format: 'srt', source: 'Thunder', kind: 'subtitles', srclang: 'zh-CN', raw: new Blob([keyword === '无效' ? '没有时间轴' : '1\n00:00:00,000 --> 00:00:02,000\n在线搜索的台词']) }],
            failedSources: keyword === '部分失败' ? ['Subtitle Cat'] : [],
          }
        },
        onSubtitlePick: async () => {
          const selected = await modal.confirm({ title: '选择网盘字幕', content: '网盘字幕.srt', confirmText: '选择此文件' })
          return selected ? { id: 'drive:subtitle', label: '网盘字幕.srt', format: 'srt', source: '网盘字幕', kind: 'subtitles', srclang: '', raw: new Blob(['1\n00:00:00,000 --> 00:00:02,000\n从网盘添加的台词']) } : null
        },
        subtitleAppearance: { ...DEFAULT_SUBTITLE_APPEARANCE },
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
      if (args.invalidSubtitle) {
        props.subtitles.value?.push({ id: 'invalid', label: '损坏的字幕', srclang: '', kind: 'subtitles', format: 'srt', source: '本地', raw: new Blob(['没有时间信息']) })
      }
      if (args.remoteSubtitle) {
        /** Canvas 通过本地文件地址演示 URL 读取，避免请求真实网络。 */
        const url = URL.createObjectURL(new Blob(['1\n00:00:00,000 --> 00:00:02,000\n从地址读取的台词']))
        onScopeDispose(() => URL.revokeObjectURL(url))
        props.subtitles.value?.push({ id: 'remote', label: '远程字幕', srclang: 'zh', kind: 'subtitles', format: 'srt', source: '网盘字幕', url })
      }
      const openedPreferences = ref('')
      const ctx = usePlayerProvide({ rootRef: root, playerElementRef: root }, props, (event, value) => {
        if (event === 'openPreferences' && typeof value === 'string')
          openedPreferences.value = value
        if (event === 'update:disabledHDR' && typeof value === 'boolean')
          props.disabledHDR = value
        if (event === 'update:showPlaylist' && typeof value === 'boolean')
          props.showPlaylist = value
        if (event === 'update:subtitleAppearance' && typeof value === 'object' && value && 'size' in value)
          props.subtitleAppearance = value
      })
      /** 媒体解码边界使用确定状态；控制栏、播放器 hooks 与 Popup Host 均使用真实实现。 */
      const core = reactive({
        type: PlayerCoreType.AvPlayer,
        canplay: true,
        paused: true,
        volume: 60,
        muted: false,
        currentTime: 874,
        isSuspended: args.suspended,
        resumeSuspended: async () => { core.isSuspended = false },
        duration: 6087,
        videoWidth: 1920,
        videoHeight: 1080,
        audioStreamId: 1,
        audioStreams: [
          { id: 1, metadata: { title: '原声', language: 'zh' } },
          { id: 2, metadata: { title: '配音', language: 'en' } },
        ],
        isSupportStream: () => true,
        setAudioStream: async (id: number) => { core.audioStreamId = id },
        setVolume: (value: number) => { core.volume = value },
        setPlaybackRate: (value: number) => { props.playbackRate = value },
        toggleMute: () => { core.muted = !core.muted },
        togglePlay: () => { core.paused = !core.paused },
        seek: async (time: number) => {
          ctx.eventMitt.emit(EVENTS.SEEKING, ctx)
          core.currentTime = time
        },
        skip: (value: number, isPercent = false) => core.seek(Math.min(core.duration, Math.max(0, isPercent ? value * core.duration : core.currentTime + value))),
        play: async () => { core.paused = false },
        pause: async () => { core.paused = true },
        getRenderElement: () => null,
        init: async () => {},
        load: async () => {},
        destroy: async () => {},
      })
      ctx.playerCore.value = core as unknown as NonNullable<PlayerContext['playerCore']['value']>
      ctx.controls.visible.value = !args.immersive
      ctx.driver.switchDriver = async () => {}
      function active(value: boolean) {
        ctx.popupActive.value = value
        ctx.controls.setHasOpenPopup(value)
        ctx.controls.setDisabledHideOnMouseLeave(value)
      }
      return { args, root, core, active, ctx, file, playlist, openedPreferences, props, openedTask }
    },
    template: `
      <div ref="root" class="flex min-h-[40rem] flex-col justify-end rounded-3xl bg-neutral">
        <PopupHost @active-change="active">
          <PlayerViewport class="h-[36rem]">
            <PlayAnimation />
            <Controls>
              <ControlHeader>
                <template #leading><BackButton /></template>
                <template #left><HeaderInfo :file-info="file" :playlist="playlist" /></template>
                <template #details><HeaderTags :file-info="file" :playlist="playlist" can-edit /></template>
                <template #right><button v-if="args.playlistDrawer" @click="props.showPlaylist = true">打开播放列表</button><span v-else class="text-sm text-white/60">播放器</span></template>
              </ControlHeader>
              <ControlMask />
              <Subtitle />
              <ControlBar>
                <template v-if="args.taskActions" #actions>
                  <PlayerControlSurface size="sm">
                    <MagnetDownload cid="1" :path="[{ cid: '1', name: '视频' }]" />
                    <OfflineTaskButton player @open="openedTask = '离线任务'" />
                    <UploadButton player :tasks="[]" :scanning="{ files: 12, folders: 2 }" @open="openedTask = '上传任务'" />
                  </PlayerControlSurface>
                </template>
              </ControlBar>
            </Controls>
            <ImmersiveProgressBar />
            <template #drawer>
              <Drawer v-if="args.playlistDrawer" v-model:open="props.showPlaylist" :modal="false" label="播放列表" class="x-player-side-drawer">
                <button @click="props.showPlaylist = false">关闭播放列表</button>
              </Drawer>
            </template>
          </PlayerViewport>
        </PopupHost>
        <output aria-label="媒体状态" class="px-6 pb-6 text-neutral-content">音量 {{ core.volume }} / {{ core.isSuspended ? '待恢复' : core.muted ? '静音' : '有声' }} / 音轨 {{ core.audioStreamId }} / {{ core.paused ? '暂停' : '播放' }} / 进度 {{ core.currentTime }}</output>
        <output aria-label="任务入口" class="sr-only">{{ openedTask }}</output>
        <output aria-label="偏好入口" class="sr-only">{{ openedPreferences }}</output>
        <output aria-label="设置状态" class="sr-only">倍速 {{ ctx.playbackRate.current.value }} / 字幕 {{ ctx.subtitles.current.value?.label ?? '关闭' }}</output>
        <output aria-label="字幕显示偏好" class="sr-only">字体大小 {{ ctx.rootProps.subtitleAppearance.size }} / 底部距离 {{ ctx.rootProps.subtitleAppearance.position }} / 样式 {{ ctx.rootProps.subtitleAppearance.style }}</output>
        <div v-if="args.immersive" class="flex gap-2 p-4">
          <button class="btn" @click="ctx.controls.visible.value = !ctx.controls.visible.value">{{ ctx.controls.visible.value ? '隐藏控制层' : '显示控制层' }}</button>
          <button class="btn" @click="core.seek(core.duration / 2)">跳转到中间</button>
          <span class="self-center text-neutral-content">方向键跳转，长按右方向键倍速播放</span>
        </div>
        <div v-if="args.searchSession" class="flex flex-wrap gap-2 p-4">
          <button class="btn btn-sm" @click="ctx.rootProps.sources.value = []">重新获取视频源</button>
          <button class="btn btn-sm" @click="ctx.rootProps.subtitleSearchKey = 'next'; ctx.rootProps.subtitleSearchKeyword = '下一集'; ctx.rootProps.sources.value = []">切换视频</button>
        </div>
      </div>
    `,
  }),
})

export const Default = meta.story({ name: '固定布局' })

export const Immersive = meta.story({ name: '沉浸式进度提示', args: { immersive: true } })

Immersive.test('沉浸式提示覆盖键盘跳转、长按倍速和通用 seek，控制层出现时隐藏', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const hint = () => canvasElement.querySelector<HTMLElement>('[data-app-player-immersive-progress]')
  await expect(hint()).not.toBeVisible()
  for (const key of ['ArrowRight', 'ArrowLeft', 'ArrowUp', 'ArrowDown', '5']) {
    await fireEvent.keyDown(window, { key })
    await waitFor(() => expect(hint()).toBeVisible())
    await fireEvent.keyUp(window, { key })
  }
  await fireEvent.keyDown(window, { key: 'ArrowRight', repeat: true })
  await waitFor(() => expect(canvas.getByLabelText('设置状态')).toHaveTextContent('倍速 15'))
  await expect(hint()).toBeVisible()
  await fireEvent.keyUp(window, { key: 'ArrowRight' })
  await waitFor(() => expect(canvas.getByLabelText('设置状态')).toHaveTextContent('倍速 1'))
  await fireEvent.click(canvas.getByRole('button', { name: '显示控制层' }))
  await waitFor(() => expect(hint()).not.toBeVisible())
  await waitFor(() => expect(canvas.getByRole('button', { name: '播放/暂停Space' })).toBeVisible())
  await fireEvent.click(canvas.getByRole('button', { name: '隐藏控制层' }))
  await waitFor(() => expect(canvasElement.querySelector('[data-app-player-progress]')).not.toBeInTheDocument())
  await fireEvent.click(canvas.getByRole('button', { name: '跳转到中间' }))
  await waitFor(() => expect(hint()).toBeVisible())
  await waitFor(() => expect(hint()).not.toBeVisible(), { timeout: 2000 })
})

Immersive.test('沉浸式提示贴合可视区域底边并复用原进度条外观', async ({ canvasElement }) => {
  const { page } = await import('vitest/browser')
  const original = { width: window.innerWidth, height: window.innerHeight }
  const canvas = within(canvasElement)
  try {
    for (const width of [1200, 390]) {
      await page.viewport(width, 844)
      await fireEvent.click(canvas.getByRole('button', { name: '跳转到中间' }))
      const hint = canvasElement.querySelector<HTMLElement>('[data-app-player-immersive-progress]')!
      await waitFor(() => expect(hint).toBeVisible())
      const viewport = canvasElement.querySelector<HTMLElement>('[data-app-player-viewport]')!
      const bounds = viewport.getBoundingClientRect()
      await waitFor(() => expect(hint.getBoundingClientRect().bottom).toBeCloseTo(bounds.bottom, 1))
      const bar = hint.getBoundingClientRect()
      await expect(bar.left).toBeCloseTo(bounds.left, 0)
      await expect(bar.right).toBeCloseTo(bounds.right, 0)
      await expect(bar.bottom).toBeCloseTo(bounds.bottom, 0)
      await expect(bar.height).toBe(4)
      await expect(getComputedStyle(hint).pointerEvents).toBe('none')
      const fill = hint.querySelector<HTMLElement>('[data-app-player-progress-value]')!
      await waitFor(() => expect(fill.getBoundingClientRect().width).toBeCloseTo(bar.width / 2, 0))
      const properties = ['backgroundColor', 'boxShadow', 'backdropFilter'] as const
      const trackStyle = getComputedStyle(fill.parentElement!)
      await expect(trackStyle.borderRadius).toBe('0px')
      const appearance = properties.map(property => [property, trackStyle[property]] as const)
      await fireEvent.click(canvas.getByRole('button', { name: '显示控制层' }))
      const normalFill = canvasElement.querySelector<HTMLElement>('[data-app-player-progress] [data-app-player-progress-value]')!
      const normalStyle = getComputedStyle(normalFill.parentElement!)
      await expect(Number.parseFloat(normalStyle.height)).toBe(bar.height * 2)
      for (const [property, value] of appearance)
        await expect(value).toBe(normalStyle[property])
      await fireEvent.click(canvas.getByRole('button', { name: '隐藏控制层' }))
      await waitFor(() => expect(canvasElement.querySelector('[data-app-player-progress]')).not.toBeInTheDocument())
    }
  }
  finally {
    await page.viewport(original.width, original.height)
  }
})

Immersive.test('沉浸式提示只接受控制层完全退场后的新操作', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const hint = canvasElement.querySelector<HTMLElement>('[data-app-player-immersive-progress]')!
  const seek = canvas.getByRole('button', { name: '跳转到中间' })
  await fireEvent.click(canvas.getByRole('button', { name: '显示控制层' }))
  const progress = canvasElement.querySelector('[data-app-player-progress]')!
  await waitFor(() => expect(canvas.getByRole('button', { name: '播放/暂停Space' })).toBeVisible())
  await fireEvent.click(seek)
  await expect(hint).not.toBeVisible()
  await fireEvent.click(canvas.getByRole('button', { name: '隐藏控制层' }))
  await expect(progress).toBeInTheDocument()
  await fireEvent.click(seek)
  await fireEvent.keyDown(window, { key: 'ArrowUp' })
  await fireEvent.keyUp(window, { key: 'ArrowUp' })
  await expect(hint).not.toBeVisible()
  await waitFor(() => expect(progress).not.toBeInTheDocument())
  await expect(hint).not.toBeVisible()
  await fireEvent.click(seek)
  await waitFor(() => expect(hint).toBeVisible())
})

Default.test('拖拽预览时隐藏整个播放器头部，松手后恢复', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const headerItems = [
    canvas.getByRole('button', { name: '返回' }),
    canvas.getByText('示例视频.MP4'),
    canvas.getByRole('group', { name: '文件标签' }),
    canvas.getByText('播放器'),
  ]
  for (const item of headerItems)
    await expect(item).toBeVisible()
  const bar = canvasElement.querySelector<HTMLElement>('[data-app-player-progress-track]')!
  const bounds = bar.getBoundingClientRect()
  const pointer = { clientX: bounds.left + bounds.width / 2, clientY: bounds.top + 1 }
  await fireEvent.mouseEnter(bar)
  await fireEvent.mouseDown(bar, pointer)
  try {
    for (const item of headerItems)
      await expect(item).not.toBeVisible()
    await expect(canvas.getByRole('button', { name: '播放/暂停Space' })).toBeVisible()
  }
  finally {
    await fireEvent.mouseUp(document, pointer)
  }
  for (const item of headerItems)
    await waitFor(() => expect(item).toBeVisible())
})

Default.test('进度条布局实时切换并保留窄屏自适应', async ({ canvasElement }) => {
  const { page } = await import('vitest/browser')
  const original = { width: window.innerWidth, height: window.innerHeight }
  const preferences = usePlayerPreferences()
  const saved = preferences.value.progressBarLayout
  const progress = canvasElement.querySelector<HTMLElement>('[data-app-player-progress]')!
  const play = within(canvasElement).getByRole('button', { name: '播放/暂停Space' })
  try {
    await page.viewport(1200, 800)
    preferences.value.progressBarLayout = 'compact'
    await waitFor(() => expect(Math.abs(progress.getBoundingClientRect().top - play.getBoundingClientRect().top)).toBeLessThan(30))
    preferences.value.progressBarLayout = 'separate'
    await waitFor(() => expect(progress.getBoundingClientRect().bottom).toBeLessThanOrEqual(play.getBoundingClientRect().top))
    await page.viewport(390, 844)
    preferences.value.progressBarLayout = 'compact'
    await waitFor(() => expect(progress.getBoundingClientRect().bottom).toBeLessThanOrEqual(play.getBoundingClientRect().top))
    preferences.value.progressBarLayout = 'separate'
    await waitFor(() => expect(progress.getBoundingClientRect().bottom).toBeLessThanOrEqual(play.getBoundingClientRect().top))
  }
  finally {
    preferences.value.progressBarLayout = saved
    await page.viewport(original.width, original.height)
  }
})

Default.test('进度预览在两端悬停和拖拽时不遮挡控制栏', async ({ canvasElement }) => {
  const { page } = await import('vitest/browser')
  const original = { width: window.innerWidth, height: window.innerHeight }
  const preferences = usePlayerPreferences()
  const saved = preferences.value.progressBarLayout
  const track = canvasElement.querySelector<HTMLElement>('[data-app-player-progress-track]')!
  const thumbnail = canvasElement.querySelector<HTMLElement>('[data-app-player-thumbnail]')!
  const caption = canvasElement.querySelector<HTMLElement>('[data-app-player-preview-caption]')!
  const play = within(canvasElement).getByRole('button', { name: '播放/暂停Space' })
  const time = within(canvasElement).getByText('14:34 / 01:41:27')
  const fullscreen = within(canvasElement).getByRole('button', { name: /全屏/ })
  try {
    for (const [width, layout] of [[1200, 'compact'], [1200, 'separate'], [390, 'compact']] as const) {
      await page.viewport(width, 844)
      preferences.value.progressBarLayout = layout
      await waitFor(() => {
        if (width === 1200 && layout === 'compact')
          expect(Math.abs(track.getBoundingClientRect().top - play.getBoundingClientRect().top)).toBeLessThan(4)
        else
          expect(track.getBoundingClientRect().bottom).toBeLessThanOrEqual(play.getBoundingClientRect().top)
      })
      const bounds = track.getBoundingClientRect()
      for (const clientX of [bounds.left + 2, bounds.right - 2]) {
        const pointer = { clientX, clientY: bounds.top + bounds.height / 2 }
        await fireEvent.mouseEnter(track, pointer)
        await fireEvent.mouseMove(track, pointer)
        await waitFor(() => expect(thumbnail).toBeVisible())
        await Promise.allSettled(thumbnail.getAnimations().map(animation => animation.finished))
        for (const dragging of [false, true]) {
          if (dragging)
            await fireEvent.mouseDown(track, pointer)
          await waitFor(() => {
            const preview = caption.getBoundingClientRect()
            for (const control of [play, time, fullscreen]) {
              if (control.getBoundingClientRect().height > 0)
                expect(preview.bottom).toBeLessThanOrEqual(control.getBoundingClientRect().top)
            }
          })
        }
        await fireEvent.mouseUp(document, pointer)
        await fireEvent.mouseLeave(track)
      }
    }
  }
  finally {
    await fireEvent.mouseUp(document)
    await fireEvent.mouseLeave(track)
    preferences.value.progressBarLayout = saved
    await page.viewport(original.width, original.height)
  }
})

Default.test('keeps paused feedback visible and fades it during playback', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const trigger = canvas.getByRole('button', { name: '播放/暂停Space' })
  const status = canvas.getByRole('status', { name: '播放状态' })
  const indicator = canvasElement.querySelector<HTMLElement>('[data-app-player-playback]')
  if (!indicator)
    throw new Error('Playback state indicator is missing')

  await expect(status).toHaveTextContent('已暂停')
  await expect(indicator).toBeVisible()
  await userEvent.click(trigger)
  await expect(status).toHaveTextContent('正在播放')
  await waitFor(() => expect(indicator).not.toBeVisible())
  await userEvent.click(trigger)
  await expect(status).toHaveTextContent('已暂停')
  await waitFor(() => expect(indicator).toBeVisible())

  await fireEvent.click(trigger)
  await fireEvent.click(trigger)
  await expect(status).toHaveTextContent('已暂停')
  await waitFor(() => expect(indicator).toHaveStyle({ opacity: '1' }))
})

export const Suspended = meta.story({ name: '等待恢复音频', args: { suspended: true } })

Suspended.test('restores audio from the volume button without covering the volume slider', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const page = within(document.body)
  const group = canvas.getByRole('group', { name: '音量控制' })
  const trigger = within(group).getByRole('button')
  const timeline = canvasElement.querySelector<HTMLElement>('[data-app-player-progress]')!
  const before = timeline.getBoundingClientRect()
  const anchor = trigger.getBoundingClientRect()
  await expect(trigger).toBeEnabled()
  await expect(trigger).toHaveAccessibleName('恢复音频')
  await userEvent.hover(trigger)
  const hint = await page.findByRole('tooltip')
  await waitFor(() => expect(hint).toBeVisible())
  await expect(within(hint).queryByRole('button')).not.toBeInTheDocument()
  await expect(canvas.queryByRole('slider', { name: '音量' })).not.toBeInTheDocument()
  await expect(hint.getBoundingClientRect().bottom).toBeLessThanOrEqual(anchor.top)

  await userEvent.click(trigger)
  await waitFor(() => expect(canvas.getByRole('status', { name: '媒体状态' })).toHaveTextContent('音量 60 / 有声'))
  await expect(trigger).toHaveAccessibleName(/^静音/)
  await waitFor(() => expect(page.queryByRole('tooltip')).not.toBeInTheDocument())
  const slider = await canvas.findByRole('slider', { name: '音量' })
  await waitFor(() => {
    expect(slider).toBeVisible()
    expect(slider).toBeEnabled()
    expect(slider.getBoundingClientRect().height).toBeGreaterThan(80)
    expect(slider.getBoundingClientRect().bottom).toBeLessThanOrEqual(trigger.getBoundingClientRect().top)
  })
  await expect(trigger.getBoundingClientRect().x).toBeCloseTo(anchor.x, 1)
  await expect(trigger.getBoundingClientRect().y).toBeCloseTo(anchor.y, 1)
  await expect(timeline.getBoundingClientRect().x).toBeCloseTo(before.x, 1)
  await expect(timeline.getBoundingClientRect().width).toBeCloseTo(before.width, 1)
  fireEvent.input(slider, { target: { value: '61' } })
  await waitFor(() => expect(canvas.getByRole('status', { name: '媒体状态' })).toHaveTextContent('音量 61 / 有声'))
  await userEvent.click(trigger)
  await expect(canvas.getByRole('status', { name: '媒体状态' })).toHaveTextContent('静音')
})

Default.test('only enables transform reset for changed rotation or flips', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const page = within(document.body)
  await userEvent.click(canvas.getByRole('button', { name: '更多' }))
  const settings = within(await page.findByRole('dialog', { name: '播放器更多设置' }))
  await userEvent.click(settings.getByRole('button', { name: '画面变换' }))
  const reset = await settings.findByRole('button', { name: '重置画面变换' })
  await waitFor(() => expect(reset).toBeVisible())
  const horizontal = settings.getByRole('button', { name: '水平翻转' })
  const vertical = settings.getByRole('button', { name: '垂直翻转' })
  await expect(reset).toBeDisabled()

  await userEvent.click(settings.getByRole('button', { name: '向左旋转' }))
  await waitFor(() => expect(settings.getByText('-90°')).toBeVisible())
  await expect(reset).toBeEnabled()
  await userEvent.click(settings.getByRole('button', { name: '向右旋转' }))
  await expect(reset).toBeDisabled()
  await userEvent.click(horizontal)
  await expect(reset).toBeEnabled()
  await userEvent.click(horizontal)
  await expect(reset).toBeDisabled()
  await userEvent.click(vertical)
  await expect(reset).toBeEnabled()

  await userEvent.click(horizontal)
  await userEvent.click(settings.getByRole('button', { name: '向右旋转' }))
  await userEvent.click(reset)
  await expect(settings.getByText('0°')).toBeVisible()
  await expect(horizontal).toHaveAttribute('aria-pressed', 'false')
  await expect(vertical).toHaveAttribute('aria-pressed', 'false')
  await expect(reset).toBeDisabled()
})

Default.test('only enables reset when color settings differ from defaults', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const page = within(document.body)
  await userEvent.click(canvas.getByRole('button', { name: '更多' }))
  const settings = within(await page.findByRole('dialog', { name: '播放器更多设置' }))
  await userEvent.click(settings.getByRole('button', { name: '视频色彩' }))
  const reset = await settings.findByRole('button', { name: '重置色彩' })
  const brightness = settings.getByRole('slider', { name: '亮度' })
  const range = settings.getByRole('slider', { name: '肤色范围' })
  const hdr = settings.getByRole('checkbox', { name: '禁用HDR' })
  await expect(reset).toBeDisabled()
  await userEvent.click(settings.getByText('禁用HDR'))
  await expect(hdr).not.toBeChecked()
  await userEvent.click(settings.getByRole('group', { name: 'HDR设置' }))
  await expect(hdr).not.toBeChecked()
  await expect(reset).toBeDisabled()

  fireEvent.input(brightness, { target: { value: '25' } })
  await waitFor(() => expect(reset).toBeEnabled())
  fireEvent.input(brightness, { target: { value: '0' } })
  await waitFor(() => expect(reset).toBeDisabled())
  fireEvent.input(range, { target: { value: '75' } })
  await waitFor(() => expect(reset).toBeEnabled())
  fireEvent.input(range, { target: { value: '50' } })
  await waitFor(() => expect(reset).toBeDisabled())

  await userEvent.click(hdr)
  await expect(hdr).toBeChecked()
  await userEvent.click(settings.getByText('禁用HDR'))
  await userEvent.click(settings.getByRole('group', { name: 'HDR设置' }))
  await expect(hdr).toBeChecked()
  await expect(reset).toBeEnabled()
  await userEvent.click(reset)
  await expect(hdr).not.toBeChecked()
  await expect(reset).toBeDisabled()
})

Default.test('resets color adjustments and HDR together', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const page = within(document.body)
  await userEvent.click(canvas.getByRole('button', { name: '更多' }))
  const settings = within(await page.findByRole('dialog', { name: '播放器更多设置' }))
  await userEvent.click(settings.getByRole('button', { name: '视频色彩' }))
  const brightness = await settings.findByRole('slider', { name: '亮度' })
  const range = settings.getByRole('slider', { name: '肤色范围' })
  const hdr = settings.getByRole('checkbox', { name: '禁用HDR' })
  await expect(hdr).not.toBeChecked()
  // 原生 range 沿 DOM input 边界输入，参数与受控 HDR 开关使用真实状态。
  fireEvent.input(brightness, { target: { value: '25' } })
  fireEvent.input(range, { target: { value: '75' } })
  await userEvent.click(hdr)
  await expect(brightness).toHaveValue('25')
  await expect(range).toHaveValue('75')
  await expect(hdr).toBeChecked()

  await userEvent.click(settings.getByRole('button', { name: '重置色彩' }))
  await expect(brightness).toHaveValue('0')
  await expect(range).toHaveValue('50')
  await expect(hdr).not.toBeChecked()
})

Default.test('keeps volume collapsed when hovering just above the button', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const trigger = canvas.getByRole('button', { name: /^静音/ })
  const bounds = trigger.getBoundingClientRect()
  const target = document.elementFromPoint(bounds.right - 2, bounds.top - 8)
  if (!target)
    throw new Error('The area above the volume button must be within the viewport')

  const user = userEvent.setup({ delay: 200 })
  await user.hover(target)
  await expect(canvas.queryByRole('slider', { name: '音量' })).not.toBeInTheDocument()
  await user.hover(trigger)
  await expect(await canvas.findByRole('slider', { name: '音量' })).toBeVisible()
})

Default.test('expands the volume capsule upward without moving the timeline', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  /** 同一指针从按钮进入滑杆，即使动作之间有延迟也不应离开整个胶囊。 */
  const user = userEvent.setup({ delay: 200 })
  const trigger = canvas.getByRole('button', { name: /^静音/ })
  const timeline = canvasElement.querySelector<HTMLElement>('[data-app-player-progress]')!
  const before = timeline.getBoundingClientRect()
  const anchor = trigger.getBoundingClientRect()
  await expect(before.width).toBeGreaterThan(100)
  await user.hover(trigger)
  const slider = await canvas.findByRole('slider')
  await waitFor(() => {
    expect(slider.getBoundingClientRect().height).toBeGreaterThan(80)
    expect(slider.getBoundingClientRect().width).toBeLessThan(anchor.width)
    expect(slider.getBoundingClientRect().bottom).toBeLessThanOrEqual(trigger.getBoundingClientRect().top)
  })
  await expect(trigger.getBoundingClientRect().y).toBeCloseTo(anchor.y, 1)
  await expect(trigger.getBoundingClientRect().x).toBeCloseTo(anchor.x, 1)
  await expect(timeline.getBoundingClientRect().x).toBeCloseTo(before.x, 1)
  await expect(timeline.getBoundingClientRect().width).toBeCloseTo(before.width, 1)
  await user.hover(slider)
  slider.focus()
  await expect(slider).toHaveFocus()
  // Testing Library 不模拟原生 range 的键盘默认行为，沿 DOM input 边界提交数值。
  fireEvent.input(slider, { target: { value: '61' } })
  await waitFor(() => expect(slider).toHaveValue('61'))
  await expect(canvas.getByRole('status', { name: '媒体状态' })).toHaveTextContent('音量 61')
  await user.click(trigger)
  await expect(canvas.getByRole('status', { name: '媒体状态' })).toHaveTextContent('静音')
})

Default.test('keeps the volume slider interactive where it crosses the separate timeline', async ({ canvasElement }) => {
  const preferences = usePlayerPreferences()
  const saved = preferences.value.progressBarLayout
  try {
    preferences.value.progressBarLayout = 'separate'
    const canvas = within(canvasElement)
    await userEvent.hover(canvas.getByRole('button', { name: /^静音/ }))
    const slider = await canvas.findByRole('slider', { name: '音量' })
    const timeline = canvasElement.querySelector<HTMLElement>('[data-app-player-progress-track]')!
    await waitFor(() => {
      const sliderRect = slider.getBoundingClientRect()
      const timelineRect = timeline.getBoundingClientRect()
      const y = (Math.max(sliderRect.top, timelineRect.top) + Math.min(sliderRect.bottom, timelineRect.bottom)) / 2
      expect(Math.min(sliderRect.bottom, timelineRect.bottom)).toBeGreaterThan(Math.max(sliderRect.top, timelineRect.top))
      expect(document.elementFromPoint(sliderRect.left + sliderRect.width / 2, y)).toBe(slider)
    })
    fireEvent.input(slider, { target: { value: '35' } })
    await waitFor(() => expect(canvas.getByRole('status', { name: '媒体状态' })).toHaveTextContent('音量 35'))
  }
  finally {
    preferences.value.progressBarLayout = saved
  }
})

Default.test('keeps volume collapsed while dragging the timeline and opens it after release', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const timeline = canvasElement.querySelector<HTMLElement>('[data-app-player-progress-track]')!
  const trigger = canvas.getByRole('button', { name: /^静音/ })
  const user = userEvent.setup({ delay: 200 })
  const bounds = timeline.getBoundingClientRect()
  await fireEvent.mouseDown(timeline, { clientX: bounds.left + bounds.width / 2, clientY: bounds.top + bounds.height / 2 })
  try {
    await user.hover(trigger)
    await expect(canvas.queryByRole('slider', { name: '音量' })).not.toBeInTheDocument()
    await fireEvent.mouseUp(document, { clientX: bounds.left, clientY: bounds.top })
    await waitFor(() => expect(canvas.getByRole('slider', { name: '音量' })).toBeVisible())
  }
  finally {
    await fireEvent.mouseUp(document)
  }
})

Default.test('folds the volume capsule after switching from keyboard to pointer on the same button', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const user = userEvent.setup()
  const trigger = canvas.getByRole('button', { name: /^静音/ })
  canvas.getByRole('button', { name: /^播放\/暂停/ }).focus()
  await user.tab()
  await expect(trigger).toHaveFocus()
  const slider = await canvas.findByRole('slider', { name: '音量' })
  await waitFor(() => expect(slider).toBeVisible())

  await user.click(trigger)
  await expect(trigger).toHaveFocus()
  await user.hover(canvas.getByRole('button', { name: /^播放\/暂停/ }))
  await waitFor(() => {
    expect(trigger).toBeVisible()
    expect(canvas.queryByRole('slider', { name: '音量' })).not.toBeInTheDocument()
  })
})

Default.test('keeps more settings and their detail pages anchored above the control bar', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const page = within(document.body)
  const trigger = canvas.getByRole('button', { name: '更多' })
  const timeline = canvasElement.querySelector<HTMLElement>('[data-app-player-progress]')!
  const before = timeline.getBoundingClientRect()
  const anchor = trigger.getBoundingClientRect()
  await expect(trigger).toBeVisible()
  await expect(canvas.queryByRole('button', { name: '未找到字幕' })).not.toBeInTheDocument()
  await expect(canvas.queryByRole('button', { name: '倍速' })).not.toBeInTheDocument()
  await expect(canvas.queryByRole('button', { name: '画面变换' })).not.toBeInTheDocument()

  trigger.focus()
  await userEvent.keyboard('{Enter}')
  const panel = await page.findByRole('dialog', { name: '播放器更多设置' })
  const settings = within(panel)
  await expect(settings.queryByRole('heading')).not.toBeInTheDocument()
  await expect(settings.queryByRole('button', { name: '关闭更多设置' })).not.toBeInTheDocument()
  await userEvent.hover(panel)
  await waitFor(() => {
    expect(panel).toBeVisible()
    expect(panel.getBoundingClientRect().width).toBeGreaterThan(200)
    expect(Math.abs(panel.getBoundingClientRect().right - anchor.right)).toBeLessThanOrEqual(1)
    expect(panel.getBoundingClientRect().bottom).toBeLessThanOrEqual(anchor.top)
  })
  await Promise.allSettled(panel.getAnimations().map(animation => animation.finished))
  const initial = panel.getBoundingClientRect()
  async function stable() {
    await waitFor(() => {
      const bounds = panel.getBoundingClientRect()
      expect(page.getAllByRole('dialog')).toHaveLength(1)
      expect(bounds.top).toBeGreaterThanOrEqual(0)
      expect(bounds.left).toBeGreaterThanOrEqual(0)
      expect(bounds.right).toBeLessThanOrEqual(document.documentElement.clientWidth)
      expect(bounds.bottom).toBeLessThanOrEqual(anchor.top)
      expect(Math.abs(bounds.width - initial.width)).toBeLessThanOrEqual(1)
      expect(Math.abs(bounds.right - initial.right)).toBeLessThanOrEqual(1)
      expect(Math.abs(bounds.bottom - initial.bottom)).toBeLessThanOrEqual(1)
      expect(Math.abs(trigger.getBoundingClientRect().x - anchor.x)).toBeLessThanOrEqual(1)
      expect(Math.abs(trigger.getBoundingClientRect().y - anchor.y)).toBeLessThanOrEqual(1)
      expect(Math.abs(timeline.getBoundingClientRect().x - before.x)).toBeLessThanOrEqual(1)
      expect(Math.abs(timeline.getBoundingClientRect().width - before.width)).toBeLessThanOrEqual(1)
    })
  }
  await stable()
  await expect(settings.getByRole('button', { name: '字幕' })).toBeEnabled()
  await userEvent.click(settings.getByRole('button', { name: '倍速' }))
  await waitFor(() => expect(settings.getByRole('heading', { name: '倍速' })).toBeVisible())
  const speed = settings.getByRole('slider', { name: '播放倍速' })
  const reset = settings.getByRole('button', { name: '重置倍速' })
  await expect(speed).toHaveAttribute('aria-valuetext', '1×')
  await expect(reset).toBeDisabled()
  speed.focus()
  await fireEvent.input(speed, { target: { value: '4' } })
  await expect(canvas.getByRole('status', { name: '设置状态' })).toHaveTextContent('倍速 1.3')
  await fireEvent.input(speed, { target: { value: '5' } })
  await expect(speed).toHaveAttribute('aria-valuetext', '1.5×')
  await expect(canvas.getByRole('status', { name: '设置状态' })).toHaveTextContent('倍速 1.5')
  await fireEvent.input(speed, { target: { value: (speed as HTMLInputElement).max } })
  await expect(speed).toHaveAttribute('aria-valuetext', '15×')
  await fireEvent.input(speed, { target: { value: (speed as HTMLInputElement).min } })
  await expect(speed).toHaveAttribute('aria-valuetext', '0.3×')
  await userEvent.click(reset)
  await expect(speed).toHaveAttribute('aria-valuetext', '1×')
  await expect(reset).toBeDisabled()
  await fireEvent.input(speed, { target: { value: '5' } })
  await stable()
  await userEvent.click(settings.getByRole('button', { name: '返回' }))
  await waitFor(() => expect(settings.getByRole('button', { name: '倍速' })).toHaveTextContent('1.5×'))
  await expect(settings.getByRole('button', { name: '倍速' })).toHaveFocus()
  await waitFor(() => expect(settings.getByRole('button', { name: '视频色彩' })).toBeVisible())
  await expect(settings.getByRole('button', { name: '音轨' })).toBeVisible()

  await userEvent.click(settings.getByRole('button', { name: '画面变换' }))
  await waitFor(() => expect(settings.getByRole('button', { name: '向左旋转' })).toBeVisible())
  await expect(settings.getByRole('heading', { name: '画面变换' })).toBeVisible()
  await expect(settings.getByRole('button', { name: '关闭更多设置' })).toBeVisible()
  await stable()
  await userEvent.click(settings.getByRole('button', { name: '返回' }))
  await waitFor(() => expect(settings.getByRole('button', { name: '画面变换' })).toBeVisible())
  await expect(settings.queryByRole('heading')).not.toBeInTheDocument()
  await expect(settings.queryByRole('button', { name: '关闭更多设置' })).not.toBeInTheDocument()
  await stable()

  await userEvent.click(settings.getByRole('button', { name: '视频色彩' }))
  await waitFor(() => expect(settings.getByText('禁用HDR')).toBeVisible())
  await stable()
  await userEvent.click(settings.getByRole('button', { name: '返回' }))
  await waitFor(() => expect(settings.getByRole('button', { name: '音轨' })).toBeVisible())
  await userEvent.click(settings.getByRole('button', { name: '音轨' }))
  await waitFor(() => expect(settings.getByRole('button', { name: /原声/ })).toBeVisible())
  await stable()
  await userEvent.click(settings.getByRole('button', { name: /配音/ }))
  await expect(canvas.getByRole('status', { name: '媒体状态' })).toHaveTextContent('音轨 2')
  await userEvent.keyboard('{Escape}')
  await waitFor(() => expect(page.queryByRole('dialog', { name: '播放器更多设置' })).not.toBeInTheDocument())
  await expect(trigger).toHaveFocus()

  await userEvent.click(trigger)
  const reopened = await page.findByRole('dialog', { name: '播放器更多设置' })
  await waitFor(() => expect(within(reopened).getByRole('button', { name: '画面变换' })).toBeVisible())
  await userEvent.click(canvas.getByRole('status', { name: '媒体状态' }))
  await waitFor(() => expect(page.queryByRole('dialog', { name: '播放器更多设置' })).not.toBeInTheDocument())
  await expect(trigger).toHaveFocus()
})

Default.test('opens the quality menu from the control bar', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const quality = canvas.getByRole('button', { name: '自动' })
  await userEvent.click(quality)
  const menu = await within(document.body).findByRole('menu', { name: '画质' })
  await waitFor(() => expect(menu).toBeVisible())
})

export const Qualities = meta.story({ name: '画质选择', args: { qualities: true } })

Qualities.test('selects quality with the keyboard and returns focus after dismissal', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const page = within(document.body)
  const trigger = canvas.getByRole('button', { name: 'Ultra' })
  const initialBounds = trigger.getBoundingClientRect()

  await expect(trigger).toHaveAttribute('aria-haspopup', 'menu')
  await expect(trigger).toHaveAttribute('aria-expanded', 'false')
  await userEvent.click(trigger)

  const menu = await page.findByRole('menu', { name: '画质' })
  const qualities = within(menu)
  await expect(trigger).toHaveAttribute('aria-expanded', 'true')
  await expect(qualities.getByRole('menuitemradio', { name: 'Ultra' })).toHaveAttribute('aria-checked', 'true')
  const lowerQuality = qualities.getByRole('menuitemradio', { name: '720P' })
  await expect(lowerQuality).toHaveAttribute('aria-checked', 'false')
  lowerQuality.focus()
  await expect(lowerQuality).toHaveFocus()
  await userEvent.keyboard('{Enter}')

  await waitFor(() => expect(page.queryByRole('menu', { name: '画质' })).not.toBeInTheDocument())
  await expect(canvas.getByRole('button', { name: '720P' })).toHaveAttribute('aria-expanded', 'false')
  const changedBounds = trigger.getBoundingClientRect()
  await expect(changedBounds.width).toBe(initialBounds.width)
  await expect(changedBounds.left).toBe(initialBounds.left)
  await userEvent.click(trigger)

  const reopened = within(await page.findByRole('menu', { name: '画质' }))
  await expect(reopened.getByRole('menuitemradio', { name: '720P' })).toHaveAttribute('aria-checked', 'true')
  await expect(reopened.getByRole('menuitemradio', { name: 'Ultra' })).toHaveAttribute('aria-checked', 'false')
  await userEvent.keyboard('{Escape}')

  await waitFor(() => expect(page.queryByRole('menu', { name: '画质' })).not.toBeInTheDocument())
  await expect(trigger).toHaveAttribute('aria-expanded', 'false')
  await expect(trigger).toHaveFocus()
})

export const Subtitles = meta.story({ name: '字幕选择与阅读', args: { subtitles: true } })

export const PlaylistDrawer = meta.story({ name: '播放列表弹层', args: { playlistDrawer: true } })

PlaylistDrawer.test('侧边栏展开时进度缩略图不超出视频区域', async ({ canvasElement }) => {
  const { page } = await import('vitest/browser')
  const original = { width: window.innerWidth, height: window.innerHeight }
  try {
    await page.viewport(1280, 844)
    await userEvent.click(within(canvasElement).getByRole('button', { name: '打开播放列表' }))
    const viewport = canvasElement.querySelector<HTMLElement>('[data-app-player-viewport]')!
    await Promise.allSettled(viewport.getAnimations().map(animation => animation.finished))
    const track = canvasElement.querySelector<HTMLElement>('[data-app-player-progress-track]')!
    const rect = track.getBoundingClientRect()
    await fireEvent.mouseEnter(track, { clientX: rect.right - 2, clientY: rect.top + rect.height / 2 })
    await fireEvent.mouseMove(track, { clientX: rect.right - 2, clientY: rect.top + rect.height / 2 })
    const thumbnail = canvasElement.querySelector<HTMLElement>('[data-app-player-thumbnail]')!
    await waitFor(() => expect(thumbnail.getBoundingClientRect().width).toBeGreaterThan(0))
    await Promise.allSettled(thumbnail.getAnimations({ subtree: true }).map(animation => animation.finished))
    await waitFor(() => {
      expect(thumbnail.getBoundingClientRect().width).toBeGreaterThan(0)
      expect(thumbnail.getBoundingClientRect().right).toBeLessThanOrEqual(viewport.getBoundingClientRect().right)
    })
  }
  finally {
    await page.viewport(original.width, original.height)
  }
})

PlaylistDrawer.test('moves the player with the playlist drawer on wide and narrow screens', async ({ canvasElement }) => {
  const { page } = await import('vitest/browser')
  const original = { width: window.innerWidth, height: window.innerHeight }
  const canvas = within(canvasElement)
  try {
    for (const width of [1280, 390]) {
      await page.viewport(width, 844)
      const viewport = canvasElement.querySelector<HTMLElement>('[data-app-player-viewport]')!
      const before = viewport.getBoundingClientRect()
      await userEvent.click(canvas.getByRole('button', { name: '打开播放列表' }))
      const dialog = await canvas.findByRole('dialog', { name: '播放列表' })
      await waitFor(() => expect(dialog).toHaveAttribute('data-ui-drawer-placement', width >= 640 ? 'end' : 'bottom'))
      await waitFor(() => expect(dialog).toHaveAttribute('data-ui-drawer-state', 'open'))
      await Promise.allSettled(dialog.querySelector<HTMLElement>('[data-ui-drawer-panel]')!.getAnimations().map(animation => animation.finished))
      const panel = dialog.querySelector<HTMLElement>('[data-ui-drawer-panel]')!.getBoundingClientRect()
      const after = viewport.getBoundingClientRect()
      expect(Math.abs((width >= 640 ? before.width - after.width - panel.width : before.height - after.height - panel.height))).toBeLessThan(2)
      await userEvent.click(within(dialog).getByRole('button', { name: '关闭播放列表' }))
      await waitFor(() => expect((dialog as HTMLDialogElement).open).toBe(false))
      await waitFor(() => {
        const restored = viewport.getBoundingClientRect()
        expect(Math.abs(restored.width - before.width)).toBeLessThan(1)
        expect(Math.abs(restored.height - before.height)).toBeLessThan(1)
      })
    }
  }
  finally {
    await page.viewport(original.width, original.height)
  }
})

export const PlaylistAndSubtitles = meta.story({ name: '播放列表与字幕', args: { playlistDrawer: true, subtitles: true } })

PlaylistAndSubtitles.test('switches from the playlist to subtitles without closing playback controls', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  await userEvent.click(canvas.getByRole('button', { name: '打开播放列表' }))
  const playlist = await canvas.findByRole('dialog', { name: '播放列表' })
  await waitFor(() => expect(playlist).toHaveAttribute('data-ui-drawer-state', 'open'))
  await openSubtitlePanel(canvasElement)
  await waitFor(() => expect(playlist).not.toBeVisible())
  await expect(canvas.getByRole('complementary', { name: '字幕' })).toBeVisible()
  await userEvent.click(canvas.getByRole('button', { name: /播放\/暂停/ }))
  await expect(canvas.getByRole('status', { name: '媒体状态' })).toHaveTextContent('播放')
  await expect(canvas.getByRole('complementary', { name: '字幕' })).toBeVisible()
})

PlaylistDrawer.test('keeps playback controls usable and closes on a video or blank click', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  await userEvent.click(canvas.getByRole('button', { name: '打开播放列表' }))
  const drawer = await canvas.findByRole('dialog', { name: '播放列表' })
  await waitFor(() => expect(drawer).toHaveAttribute('data-ui-drawer-state', 'open'))
  const playback = canvasElement.querySelector<HTMLElement>('[data-app-player-play-area]')!
  await userEvent.click(canvas.getByRole('button', { name: /播放\/暂停/ }))
  await expect(canvas.getByRole('status', { name: '媒体状态' })).toHaveTextContent('播放')
  await expect(drawer).toBeVisible()
  await userEvent.keyboard(' ')
  await expect(canvas.getByRole('status', { name: '媒体状态' })).toHaveTextContent('暂停')
  await expect(drawer).toBeVisible()
  await userEvent.click(playback)
  await waitFor(() => expect(drawer).not.toBeVisible())
  await expect(canvas.getByRole('status', { name: '媒体状态' })).toHaveTextContent('暂停')
  await userEvent.click(playback)
  await expect(canvas.getByRole('status', { name: '媒体状态' })).toHaveTextContent('播放')
  await userEvent.click(canvas.getByRole('button', { name: '打开播放列表' }))
  await waitFor(() => expect(drawer).toBeVisible())
  const blank = canvasElement.querySelector<HTMLElement>('[data-app-player-viewport]')!
  const pointer = { pointerId: 1, isPrimary: true, button: 0, clientX: 20, clientY: 20 }
  await fireEvent.pointerDown(blank, pointer)
  await fireEvent.pointerMove(blank, { ...pointer, clientX: 50 })
  await fireEvent.pointerUp(blank, pointer)
  await fireEvent.click(blank, { button: 0 })
  await expect(drawer).toBeVisible()
  await userEvent.click(blank)
  await waitFor(() => expect(drawer).not.toBeVisible())
})

Subtitles.test('closes subtitles without toggling playback when the video is clicked', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  await openSubtitlePanel(canvasElement)
  const playback = canvasElement.querySelector<HTMLElement>('[data-app-player-play-area]')!
  await userEvent.click(playback)
  await waitFor(() => expect(canvas.queryByRole('complementary', { name: '字幕' })).not.toBeInTheDocument())
  await expect(canvas.getByRole('status', { name: '媒体状态' })).toHaveTextContent('暂停')
  await userEvent.click(playback)
  await expect(canvas.getByRole('status', { name: '媒体状态' })).toHaveTextContent('播放')
})
export const SubtitleLoading = meta.story({ name: '字幕查找中', args: { subtitles: true, subtitleState: 'loading' } })
export const SubtitleInitialLoading = meta.story({ name: '首次查找字幕', args: { subtitleState: 'loading' } })
export const SubtitleFailure = meta.story({ name: '字幕获取失败', args: { subtitleState: 'failed' } })
export const SubtitlePartialFailure = meta.story({ name: '部分字幕可用', args: { subtitles: true, subtitleState: 'partial' } })
export const SubtitleInvalid = meta.story({ name: '字幕无法启用', args: { subtitles: true, invalidSubtitle: true } })
export const SubtitleDelayedSelection = meta.story({ name: '字幕启用中的加载失败', args: { subtitles: true, remoteSubtitle: true } })

Subtitles.test('toggles subtitles in the more menu and retains the subtitle panel entry', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  await userEvent.click(canvas.getByRole('button', { name: '更多' }))
  const menu = within(await within(document.body).findByRole('dialog', { name: '播放器更多设置' }))
  const toggle = menu.getByRole('switch', { name: '显示字幕' })
  await expect(toggle).not.toBeChecked()
  await expect(menu.getByRole('button', { name: '字幕' })).toHaveTextContent(/^字幕$/)
  await userEvent.click(toggle)
  await waitFor(() => expect(toggle).toBeChecked())
  await waitFor(() => expect(canvas.getByRole('status', { name: '设置状态' })).not.toHaveTextContent('字幕 关闭'))
  const currentLabel = canvas.getByRole('status', { name: '设置状态' }).textContent!.split('字幕 ')[1]!
  await waitFor(() => expect(menu.getByTitle(currentLabel)).toBeVisible())
  await userEvent.click(toggle)
  await waitFor(() => expect(toggle).not.toBeChecked())
  await expect(canvas.getByRole('status', { name: '设置状态' })).toHaveTextContent('字幕 关闭')
  await expect(menu.queryByTitle(currentLabel)).not.toBeInTheDocument()
  await userEvent.click(menu.getByRole('button', { name: '打开字幕列表' }))
  await expect(await canvas.findByRole('complementary', { name: '字幕' })).toBeVisible()
})

SubtitleInitialLoading.test('disables the subtitle switch until subtitles are available', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  await userEvent.click(canvas.getByRole('button', { name: '更多' }))
  const menu = within(await within(document.body).findByRole('dialog', { name: '播放器更多设置' }))
  await expect(menu.getByRole('switch', { name: '显示字幕' })).toBeDisabled()
  await expect(menu.getByRole('button', { name: '字幕' })).toBeEnabled()
})

async function openSubtitlePanel(canvasElement: HTMLElement) {
  const canvas = within(canvasElement)
  const existing = canvas.queryByRole('complementary', { name: '字幕' })
  if (existing)
    return within(existing)
  await userEvent.click(canvas.getByRole('button', { name: '更多' }))
  const more = within(await within(document.body).findByRole('dialog', { name: '播放器更多设置' }))
  const entry = more.getByRole('button', { name: '字幕' })
  await expect(entry).toBeEnabled()
  await userEvent.click(entry)
  const panel = await canvas.findByRole('complementary', { name: '字幕' })
  const drawer = panel.closest<HTMLDialogElement>('dialog')!
  await waitFor(() => expect(drawer.dataset.uiDrawerState).toBe('open'))
  await Promise.allSettled(drawer.querySelector<HTMLElement>('[data-ui-drawer-panel]')!.getAnimations().map(animation => animation.finished))
  await waitFor(() => {
    const list = panel.querySelector('ul')
    if (list && list.style.height !== '0px')
      expect(list.querySelector('li')).not.toBeNull()
  })
  return within(panel)
}

Subtitles.test('moves the player with the subtitle drawer and restores it on Escape', async ({ canvasElement }) => {
  const viewport = canvasElement.querySelector<HTMLElement>('[data-app-player-viewport]')!
  const before = viewport.getBoundingClientRect()
  const panel = await openSubtitlePanel(canvasElement)
  const dialog = panel.getByRole('heading', { name: '字幕' }).closest<HTMLDialogElement>('dialog')!
  await expect(dialog).toHaveAttribute('aria-modal', 'false')
  await expect(dialog).toHaveAttribute('data-ui-drawer-placement', matchMedia('(min-width: 40rem)').matches ? 'end' : 'bottom')
  await waitFor(() => {
    const current = viewport.getBoundingClientRect()
    expect(matchMedia('(min-width: 40rem)').matches ? current.width : current.height)
      .toBeLessThan(matchMedia('(min-width: 40rem)').matches ? before.width : before.height)
  })
  await userEvent.keyboard('{Escape}')
  await waitFor(() => expect(dialog.open).toBe(false))
  await waitFor(() => {
    const restored = viewport.getBoundingClientRect()
    expect(Math.abs(restored.width - before.width)).toBeLessThan(1)
    expect(Math.abs(restored.height - before.height)).toBeLessThan(1)
  })
})

Subtitles.test('pushes the player above the bottom subtitle drawer on a narrow screen', async ({ canvasElement }) => {
  const { page } = await import('vitest/browser')
  const original = { width: window.innerWidth, height: window.innerHeight }
  try {
    await page.viewport(390, 844)
    const viewport = canvasElement.querySelector<HTMLElement>('[data-app-player-viewport]')!
    const height = viewport.getBoundingClientRect().height
    const panel = await openSubtitlePanel(canvasElement)
    const dialog = panel.getByRole('heading', { name: '字幕' }).closest<HTMLDialogElement>('dialog')!
    await expect(dialog).toHaveAttribute('data-ui-drawer-placement', 'bottom')
    await waitFor(() => expect(viewport.getBoundingClientRect().height).toBeLessThan(height))
    await expect(panel.getByRole('button', { name: '关闭字幕面板' })).toBeVisible()
    await userEvent.click(panel.getByRole('button', { name: '关闭字幕面板' }))
    await waitFor(() => expect(dialog.open).toBe(false))
    await waitFor(() => expect(Math.abs(viewport.getBoundingClientRect().height - height)).toBeLessThan(1))
  }
  finally {
    await page.viewport(original.width, original.height)
  }
})

Subtitles.test('keeps the display switch and subtitle actions in the header', async ({ canvasElement }) => {
  const panel = await openSubtitlePanel(canvasElement)
  const header = panel.getByRole('heading', { name: '字幕' }).closest('header')!
  await expect(header).toContainElement(panel.getByRole('switch', { name: '显示字幕' }))
  await expect(header).toContainElement(panel.getByRole('button', { name: '重新查找' }))
  await expect(header).toContainElement(panel.getByRole('button', { name: '设置' }))
  await expect(header).toContainElement(panel.getByRole('button', { name: '关闭字幕面板' }))
})

Subtitles.test('shows the use action on hover and keyboard focus', async ({ canvasElement }) => {
  const { page } = await import('vitest/browser')
  const panel = await openSubtitlePanel(canvasElement)
  const preview = panel.getByRole('button', { name: '查看 English' })
  const use = panel.getByRole('button', { name: '使用 English' })
  await page.elementLocator(panel.getByRole('heading', { name: '字幕' })).hover()
  await expect(use).not.toBeVisible()
  await page.elementLocator(preview).hover()
  await expect(use).toBeVisible()
  await page.elementLocator(panel.getByRole('heading', { name: '字幕' })).hover()
  preview.focus()
  await expect(use).toBeVisible()
  await userEvent.click(use)
  await waitFor(() => expect(use).toHaveAttribute('aria-pressed', 'true'))
  await expect(use).toHaveTextContent('使用中')
})

async function selectSubtitle(canvasElement: HTMLElement, label: string) {
  const settings = await openSubtitlePanel(canvasElement)
  await userEvent.click(await settings.findByRole('button', { name: `使用 ${label}` }))
  await waitFor(() => expect(within(canvasElement).getByRole('status', { name: '设置状态' })).toHaveTextContent(`字幕 ${label}`))
  await expect(within(canvasElement).getByRole('complementary', { name: '字幕' })).toBeVisible()
  await userEvent.click(settings.getByRole('button', { name: '关闭字幕面板' }))
  await waitFor(() => expect(within(canvasElement).queryByRole('complementary', { name: '字幕' })).not.toBeInTheDocument())
}

async function expectSubtitlePageTransition(heading: HTMLElement, direction: 'forward' | 'back', previousStack?: HTMLElement) {
  const stack = heading.closest<HTMLElement>('[data-ui-navigation-stack]')
  if (!stack)
    throw new Error('The subtitle page heading must belong to its navigation transition')
  if (previousStack)
    await expect(stack).toBe(previousStack)
  await expect(stack).toHaveAttribute('data-ui-navigation-direction', direction)

  let animations: Animation[] = []
  await waitFor(() => {
    animations = []
    for (let element: HTMLElement | null = heading; element && element !== stack; element = element.parentElement) {
      animations.push(...element.getAnimations().filter(animation => animation.effect instanceof KeyframeEffect
        && animation.effect.getKeyframes().some(frame => frame.transform !== undefined || frame.opacity !== undefined)))
    }
    expect(animations.length).toBeGreaterThan(0)
  })
  await Promise.allSettled(animations.map(animation => animation.finished))
  return stack
}

Subtitles.test('keeps direct subtitle actions below the scrolling list on narrow and wide screens', async ({ canvasElement }) => {
  const { page } = await import('vitest/browser')
  const original = { width: window.innerWidth, height: window.innerHeight }
  try {
    for (const width of [320, 1280]) {
      await page.viewport(width, 844)
      const panel = await openSubtitlePanel(canvasElement)
      const actions = await panel.findByRole('group', { name: '添加字幕' })
      const buttons = within(actions)
      await expect(buttons.getByRole('button', { name: '在线搜索' })).toBeVisible()
      await expect(buttons.getByRole('button', { name: '从本地选择' })).toBeVisible()
      await expect(buttons.getByRole('button', { name: '从网盘选择' })).toBeVisible()
      await expect(panel.queryByRole('button', { name: '添加字幕' })).not.toBeInTheDocument()
      const last = panel.getByRole('button', { name: '使用 示例字幕 8' })
      last.scrollIntoView({ block: 'nearest' })
      await waitFor(() => expect(last.getBoundingClientRect().bottom).toBeLessThanOrEqual(actions.getBoundingClientRect().top))
      for (const button of buttons.getAllByRole('button')) {
        await expect(button.getBoundingClientRect().left).toBeGreaterThanOrEqual(0)
        await expect(button.getBoundingClientRect().right).toBeLessThanOrEqual(width)
      }
      await userEvent.click(panel.getByRole('button', { name: '关闭字幕面板' }))
      await waitFor(() => expect(within(canvasElement).queryByRole('complementary', { name: '字幕' })).not.toBeInTheDocument())
    }
  }
  finally {
    await page.viewport(original.width, original.height)
  }
})

Subtitles.test('transitions the whole subtitle reading page forward and back while restoring focus', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const panel = await openSubtitlePanel(canvasElement)
  await userEvent.click(panel.getByRole('button', { name: '查看 English' }))
  const reading = within(await canvas.findByRole('complementary', { name: '字幕预览' }))
  const stack = await expectSubtitlePageTransition(reading.getByRole('heading', { name: 'English' }), 'forward')
  await expect(reading.getByRole('button', { name: '关闭字幕内容面板' })).toHaveFocus()
  await userEvent.click(reading.getByRole('button', { name: '返回字幕列表' }))
  await expectSubtitlePageTransition(await canvas.findByRole('heading', { name: '字幕' }), 'back', stack)
  await waitFor(() => expect(canvas.getByRole('button', { name: '查看 English' })).toHaveFocus())
  await expect(canvas.queryByRole('complementary', { name: '字幕预览' })).not.toBeInTheDocument()
})

Default.test('keeps the subtitle entry available when no subtitles were found', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const trigger = canvas.getByRole('button', { name: '更多' })
  await expect(trigger).toBeEnabled()
  const settings = await openSubtitlePanel(canvasElement)
  const result = within(await settings.findByRole('group', { name: '字幕查找结果' }))
  await waitFor(() => expect(result.getByText('未找到字幕')).toBeVisible())
  await expect(settings.queryByText('可用字幕 · 0')).not.toBeInTheDocument()
  await expect(settings.getByRole('button', { name: '从本地选择' })).toBeVisible()
  await expect(settings.getByRole('button', { name: '在线搜索' })).toBeVisible()
  await expect(settings.queryByRole('button', { name: '添加字幕' })).not.toBeInTheDocument()
  await userEvent.click(settings.getByRole('button', { name: '重新查找' }))
  await waitFor(() => expect(result.getByText('未找到字幕')).toBeVisible())
  await expect(settings.getByRole('region', { name: '字幕' })).toHaveFocus()
  await userEvent.keyboard('{Escape}')
  await waitFor(() => expect(trigger).toHaveFocus())
})

Subtitles.test('opens subtitle selection from more in the existing sidebar and keeps it open after switching', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const page = within(document.body)
  await expect(canvas.queryByRole('button', { name: '字幕' })).not.toBeInTheDocument()
  const trigger = canvas.getByRole('button', { name: '更多' })
  await userEvent.click(trigger)
  const more = within(await page.findByRole('dialog', { name: '播放器更多设置' }))
  const entry = more.getByRole('button', { name: '字幕' })
  entry.focus()
  await userEvent.keyboard('{Enter}')
  const sidebar = await canvas.findByRole('complementary', { name: '字幕' })
  const settings = within(sidebar)
  const viewport = canvasElement.querySelector<HTMLElement>('[data-app-player-viewport]')!
  await expect(page.queryByRole('dialog', { name: '播放器更多设置' })).not.toBeInTheDocument()
  await expect(sidebar).not.toHaveAttribute('aria-modal')
  await expect(sidebar.getBoundingClientRect().left).toBeGreaterThanOrEqual(viewport.getBoundingClientRect().right)
  await userEvent.click(canvas.getByRole('button', { name: '播放/暂停Space' }))
  await expect(canvas.getByRole('status', { name: '媒体状态' })).toHaveTextContent('播放 / 进度 874')
  await expect(sidebar).toBeVisible()
  await userEvent.click(canvas.getByRole('button', { name: '播放/暂停Space' }))
  await userEvent.click(settings.getByRole('button', { name: '使用 简体中文' }))
  await waitFor(() => expect(settings.getByRole('button', { name: '使用 简体中文' })).toHaveAttribute('aria-pressed', 'true'))
  await expect(sidebar).toBeVisible()
  await expect(settings.getByRole('button', { name: '使用 简体中文' })).toHaveTextContent('使用中')
  await expect(settings.getByRole('button', { name: '查看 简体中文' })).toBeVisible()
  await userEvent.click(settings.getByRole('button', { name: '使用 English' }))
  await waitFor(() => expect(settings.getByRole('button', { name: '使用 English' })).toHaveAttribute('aria-pressed', 'true'))
  await expect(canvas.getByRole('status', { name: '设置状态' })).toHaveTextContent('字幕 English')
  const subtitleSwitch = settings.getByRole('switch', { name: '显示字幕' })
  await userEvent.click(subtitleSwitch)
  await waitFor(() => expect(canvas.getByRole('status', { name: '设置状态' })).toHaveTextContent('字幕 关闭'))
  await expect(sidebar).toBeVisible()
  await expect(subtitleSwitch).not.toBeChecked()
  await expect(subtitleSwitch).toBeEnabled()
  await expect(subtitleSwitch).toHaveFocus()
  await userEvent.keyboard('{Escape}')
  await waitFor(() => expect(canvas.queryByRole('complementary', { name: '字幕' })).not.toBeInTheDocument())
  await expect(trigger).toHaveFocus()
})

Subtitles.test('restores the last subtitle through the display switch and enables a file selected while off', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  await selectSubtitle(canvasElement, 'English')
  const settings = await openSubtitlePanel(canvasElement)
  const sidebar = canvas.getByRole('complementary', { name: '字幕' })
  const subtitleSwitch = settings.getByRole('switch', { name: '显示字幕' })
  await expect(settings.getByRole('button', { name: '查看 English' })).toBeVisible()
  await expect(settings.queryByRole('button', { name: /^下载 / })).not.toBeInTheDocument()
  await expect(subtitleSwitch).toBeChecked()
  await expect(settings.queryByRole('button', { name: '关闭字幕' })).not.toBeInTheDocument()
  await userEvent.click(subtitleSwitch)
  await waitFor(() => expect(canvas.getByRole('status', { name: '设置状态' })).toHaveTextContent('字幕 关闭'))
  await expect(subtitleSwitch).not.toBeChecked()
  await expect(settings.getByRole('button', { name: '使用 English' })).toHaveAttribute('aria-pressed', 'false')
  await expect(sidebar).toBeVisible()

  subtitleSwitch.focus()
  await userEvent.keyboard(' ')
  await waitFor(() => expect(canvas.getByRole('status', { name: '设置状态' })).toHaveTextContent('字幕 English'))
  await expect(subtitleSwitch).toBeChecked()
  await expect(subtitleSwitch).toHaveFocus()
  await expect(settings.getByRole('button', { name: '使用 English' })).toHaveAttribute('aria-pressed', 'true')
  await expect(sidebar).toBeVisible()

  await userEvent.keyboard(' ')
  await waitFor(() => expect(subtitleSwitch).not.toBeChecked())
  await userEvent.click(settings.getByRole('button', { name: '使用 简体中文' }))
  await waitFor(() => expect(canvas.getByRole('status', { name: '设置状态' })).toHaveTextContent('字幕 简体中文'))
  await expect(subtitleSwitch).toBeChecked()
  await expect(settings.getByRole('button', { name: '使用 简体中文' })).toHaveAttribute('aria-pressed', 'true')
  await expect(settings.getByRole('button', { name: '使用 简体中文' })).toHaveTextContent('使用中')
  await expect(sidebar).toBeVisible()
})

Subtitles.test('uses the subtitle and seeks from the whole timeline row without changing playback', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  await selectSubtitle(canvasElement, '简体中文')
  const settings = await openSubtitlePanel(canvasElement)
  await userEvent.click(settings.getByRole('button', { name: '查看 English' }))
  const panel = await canvas.findByRole('complementary', { name: '字幕预览' })
  const preview = within(panel)
  await preview.findByText('Seek to this line')
  await waitFor(() => expect(preview.getByRole('heading', { name: 'English' })).toBeVisible())
  await expect(canvas.getByRole('status', { name: '设置状态' })).toHaveTextContent('字幕 简体中文')
  await userEvent.click(preview.getByText('Seek to this line'))
  await expect(canvas.getByRole('status', { name: '设置状态' })).toHaveTextContent('字幕 简体中文')
  await userEvent.click(preview.getByRole('button', { name: '使用并跳转到 00:01:12.040' }))
  await waitFor(() => expect(canvas.getByRole('status', { name: '媒体状态' })).toHaveTextContent('暂停 / 进度 72.04'))
  const timestamp = preview.getByRole('button', { name: '跳转到 00:01:12.040' })
  await expect(canvas.getByRole('status', { name: '设置状态' })).toHaveTextContent('字幕 English')
  await expect(timestamp.closest('li')).toHaveAttribute('aria-current', 'time')
  await waitFor(() => expect(preview.getByRole('button', { name: '使用中' })).toHaveAttribute('aria-disabled', 'true'))
  await expect(panel).toBeVisible()
  await userEvent.click(canvas.getByRole('button', { name: '播放/暂停Space' }))
  await userEvent.click(preview.getByRole('button', { name: '返回字幕列表' }))
  const list = within(await canvas.findByRole('complementary', { name: '字幕' }))
  await userEvent.click(list.getByRole('button', { name: '查看 简体中文' }))
  const chinesePreview = within(await canvas.findByRole('complementary', { name: '字幕预览' }))
  const chinese = await chinesePreview.findByRole('button', { name: '使用并跳转到 00:01:08.500' })
  chinese.focus()
  await userEvent.keyboard('{Enter}')
  await waitFor(() => expect(canvas.getByRole('status', { name: '媒体状态' })).toHaveTextContent('播放 / 进度 68.5'))
  await expect(canvas.getByRole('status', { name: '设置状态' })).toHaveTextContent('字幕 简体中文')
})

Subtitles.test('returns to the same list action while closing reading ends the task', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const page = within(document.body)
  const viewport = canvasElement.querySelector<HTMLElement>('[data-app-player-viewport]')!
  const initialWidth = viewport.getBoundingClientRect().width
  await selectSubtitle(canvasElement, '简体中文')
  const settings = await openSubtitlePanel(canvasElement)
  const listBounds = canvas.getByRole('complementary', { name: '字幕' }).getBoundingClientRect()
  const view = settings.getByRole('button', { name: '查看 示例字幕 8' })
  view.focus()
  await userEvent.keyboard('{Enter}')
  const panel = await canvas.findByRole('complementary', { name: '字幕预览' })
  const preview = within(panel)
  const text = await preview.findByText('示例', { exact: true })
  await expect(preview.getByRole('button', { name: '关闭字幕内容面板' })).toHaveFocus()
  await expect(viewport.getBoundingClientRect().width).toBeLessThan(initialWidth)
  await expect(panel.getBoundingClientRect().left).toBeCloseTo(listBounds.left, 0)
  await expect(panel.getBoundingClientRect().width).toBeCloseTo(listBounds.width, 0)
  const fullscreen = document.fullscreenElement
  await userEvent.dblClick(text)
  await expect(fireEvent.contextMenu(text)).toBe(true)
  fireEvent.wheel(text, { deltaY: 120 })
  await expect(document.fullscreenElement).toBe(fullscreen)
  await expect(page.queryByRole('menu', { name: '播放器操作' })).not.toBeInTheDocument()
  await waitFor(() => expect(canvas.getByRole('status', { name: '媒体状态' })).toHaveTextContent('暂停 / 进度 874'))
  preview.getByRole('button', { name: '显示原文' }).focus()
  await userEvent.keyboard(' ')
  await waitFor(() => expect(preview.getByRole('button', { name: '显示时间轴' })).toBeVisible())
  await expect(canvas.getByRole('status', { name: '媒体状态' })).toHaveTextContent('暂停 / 进度 874')
  await userEvent.click(preview.getByRole('button', { name: '返回字幕列表' }))
  const returned = within(await page.findByRole('complementary', { name: '字幕' }))
  await waitFor(() => expect(returned.getByRole('button', { name: '查看 示例字幕 8' })).toHaveFocus())
  await expect(canvas.queryByRole('complementary', { name: '字幕预览' })).not.toBeInTheDocument()
  await userEvent.click(returned.getByRole('button', { name: '查看 English' }))
  const reading = within(await canvas.findByRole('complementary', { name: '字幕预览' }))
  await reading.findByText('Hello', { exact: true })
  await userEvent.keyboard('{Escape}')
  await waitFor(() => expect(canvas.queryByRole('complementary', { name: '字幕预览' })).not.toBeInTheDocument())
  await expect(page.queryByRole('complementary', { name: '字幕' })).not.toBeInTheDocument()
  await expect(canvas.getByRole('button', { name: '更多' })).toHaveFocus()
  await expect(viewport.getBoundingClientRect().width).toBeCloseTo(initialWidth, 0)
})

Subtitles.test('keeps subtitle selection and reading below the video on small screens', async ({ canvasElement }) => {
  const { page } = await import('vitest/browser')
  const original = { width: window.innerWidth, height: window.innerHeight }
  const canvas = within(canvasElement)
  const documentPage = within(document.body)
  try {
    await page.viewport(390, 844)
    const settings = await openSubtitlePanel(canvasElement)
    const sidebar = canvas.getByRole('complementary', { name: '字幕' })
    const viewport = canvasElement.querySelector<HTMLElement>('[data-app-player-viewport]')!
    await expect(sidebar).not.toHaveAttribute('aria-modal')
    await expect(documentPage.queryByRole('dialog')).not.toBeInTheDocument()
    await waitFor(() => {
      expect(sidebar.getBoundingClientRect().top).toBeGreaterThanOrEqual(viewport.getBoundingClientRect().bottom)
      expect(sidebar.getBoundingClientRect().right).toBeLessThanOrEqual(window.innerWidth)
    })
    await userEvent.click(settings.getByRole('button', { name: '查看 English' }))
    const panel = await canvas.findByRole('complementary', { name: '字幕预览' })
    const preview = within(panel)
    await preview.findByText('Hello', { exact: true })
    const video = canvasElement.querySelector<HTMLElement>('[data-app-player-viewport]')!
    await waitFor(() => {
      expect(preview.getByRole('region', { name: '字幕正文' }).getBoundingClientRect().height).toBeGreaterThanOrEqual(80)
      expect(panel.getBoundingClientRect().top).toBeGreaterThanOrEqual(video.getBoundingClientRect().bottom)
      expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(window.innerWidth)
      expect(panel.getBoundingClientRect().right).toBeLessThanOrEqual(window.innerWidth)
    })
    await userEvent.click(preview.getByRole('button', { name: '关闭字幕内容面板' }))
    await waitFor(() => expect(canvas.queryByRole('complementary', { name: '字幕预览' })).not.toBeInTheDocument())
    await expect(documentPage.queryByRole('dialog')).not.toBeInTheDocument()
  }
  finally {
    await page.viewport(original.width, original.height)
  }
})

Subtitles.test('reveals the current subtitle when reopening a long list without scrolling the page', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const page = within(document.body)
  await selectSubtitle(canvasElement, '示例字幕 8')
  const scroll = window.scrollY
  const settings = await openSubtitlePanel(canvasElement)
  const selected = settings.getByRole('button', { name: '使用 示例字幕 8' })
  const panel = page.getByRole('complementary', { name: '字幕' })
  await Promise.allSettled(panel.getAnimations({ subtree: true }).map(animation => animation.finished))
  await expect(selected).toHaveAttribute('aria-pressed', 'true')
  await expect(selected.getBoundingClientRect().top).toBeGreaterThanOrEqual(settings.getByRole('heading', { name: '字幕' }).closest('header')!.getBoundingClientRect().bottom)
  await expect(selected.getBoundingClientRect().bottom).toBeLessThanOrEqual(panel.getBoundingClientRect().bottom)
  await expect(window.scrollY).toBe(scroll)
  await userEvent.keyboard('{Escape}')
  await waitFor(() => expect(canvas.getByRole('button', { name: '更多' })).toHaveFocus())
})

SubtitleLoading.test('allows available subtitles to be selected while other sources are loading', async ({ canvasElement }) => {
  const settings = await openSubtitlePanel(canvasElement)
  await expect(settings.queryByText('正在查找更多字幕…')).not.toBeInTheDocument()
  await expect(settings.getByRole('status', { name: '正在查找更多字幕' })).toBeInTheDocument()
  await expect(canvasElement.querySelector('[data-ui-progress]')).toBeInTheDocument()
  await expect(settings.getByRole('button', { name: '使用 简体中文' })).toBeEnabled()
  await expect(settings.queryByRole('button', { name: '重新查找' })).not.toBeInTheDocument()
  await userEvent.click(settings.getByRole('button', { name: '使用 简体中文' }))
  await waitFor(() => expect(within(canvasElement).getByRole('status', { name: '设置状态' })).toHaveTextContent('字幕 简体中文'))
})

SubtitleInitialLoading.test('hides retry while the first subtitle search is running', async ({ canvasElement }) => {
  const settings = await openSubtitlePanel(canvasElement)
  await expect(settings.getByText('正在查找字幕…')).toBeVisible()
  await expect(canvasElement.querySelector('[data-ui-progress]')).toBeInTheDocument()
  await expect(settings.queryByRole('button', { name: /重新查找|重试查找/ })).not.toBeInTheDocument()
  await expect(settings.getByRole('button', { name: '从本地选择' })).toBeEnabled()
})

SubtitleFailure.test('distinguishes fetch failure from no results and retries in place', async ({ canvasElement }) => {
  const settings = await openSubtitlePanel(canvasElement)
  await expect(settings.getByRole('alert')).toHaveTextContent('暂时无法获取字幕')
  await expect(settings.queryByText('未找到字幕')).not.toBeInTheDocument()
  await userEvent.click(settings.getByRole('button', { name: '重试查找' }))
  await waitFor(() => expect(settings.getByText('未找到字幕')).toBeVisible())
  await expect(settings.getByRole('button', { name: '重新查找' })).toBeVisible()
  await expect(settings.queryByRole('alert')).not.toBeInTheDocument()
})

SubtitlePartialFailure.test('retains usable subtitles when another source fails', async ({ canvasElement }) => {
  const settings = await openSubtitlePanel(canvasElement)
  await expect(settings.queryByText('迅雷 暂时不可用')).not.toBeInTheDocument()
  const warning = settings.getByRole('button', { name: '查看字幕来源提示' })
  const toggle = settings.getByRole('switch', { name: '显示字幕' })
  const refresh = settings.getByRole('button', { name: '重试查找' })
  const options = settings.getByRole('button', { name: '设置' })
  await expect(toggle.getBoundingClientRect().right).toBeLessThanOrEqual(refresh.getBoundingClientRect().left)
  await expect(refresh.getBoundingClientRect().right).toBeLessThanOrEqual(warning.getBoundingClientRect().left)
  await expect(warning.getBoundingClientRect().right).toBeLessThanOrEqual(options.getBoundingClientRect().left)
  await userEvent.click(warning)
  await expect(within(document.body).getByRole('dialog', { name: '字幕来源提示' })).toHaveTextContent('来源 迅雷 暂时不可用')
  await userEvent.click(warning)
  await expect(settings.getByRole('button', { name: '使用 简体中文' })).toBeEnabled()
  await userEvent.click(settings.getByRole('button', { name: '重试查找' }))
  await waitFor(() => expect(settings.queryByText('迅雷 暂时不可用')).not.toBeInTheDocument())
  await expect(settings.getByRole('button', { name: '使用 简体中文' })).toBeInTheDocument()
})

SubtitleInvalid.test('shows selection failure while retaining the subtitle already in use', async ({ canvasElement }) => {
  await selectSubtitle(canvasElement, '简体中文')
  const settings = await openSubtitlePanel(canvasElement)
  const invalid = settings.getByRole('button', { name: '使用 损坏的字幕' })
  invalid.focus()
  await userEvent.keyboard('{Enter}')
  const warning = await settings.findByRole('button', { name: '查看 损坏的字幕 不可用原因' })
  await expect(settings.queryByRole('button', { name: '使用 损坏的字幕' })).not.toBeInTheDocument()
  await expect(settings.queryByText(/没有可显示的内容/)).not.toBeInTheDocument()
  await expect(warning).toHaveFocus()
  await userEvent.click(warning)
  await expect(within(document.body).getByRole('dialog', { name: '损坏的字幕 不可用原因' })).toHaveTextContent('没有可显示的内容')
  await expect(within(canvasElement).getByRole('status', { name: '设置状态' })).toHaveTextContent('字幕 简体中文')
  await expect(settings.getByRole('button', { name: '使用 简体中文' })).toHaveAttribute('aria-pressed', 'true')
})

SubtitleDelayedSelection.test('keeps the display switch steady while another subtitle loads and becomes active', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const originalFetch = window.fetch
  let finish!: (response: Response) => void
  const response = new Promise<Response>((resolve) => {
    finish = resolve
  })
  window.fetch = (...args) => String(args[0]).startsWith('blob:') ? response : originalFetch(...args)
  try {
    await selectSubtitle(canvasElement, '简体中文')
    const panel = await openSubtitlePanel(canvasElement)
    const subtitleSwitch = panel.getByRole('switch', { name: '显示字幕' })
    const status = panel.getByRole('status', { name: '字幕显示状态' })
    const bounds = subtitleSwitch.getBoundingClientRect()
    await expect(status).toHaveTextContent('已开启')
    await userEvent.click(panel.getByRole('button', { name: '使用 远程字幕' }))
    await waitFor(() => expect(panel.getByRole('button', { name: '使用 远程字幕' })).toHaveAttribute('aria-busy', 'true'))
    await expect(status).toHaveTextContent('已开启')
    await expect(subtitleSwitch).toBeChecked()
    await expect(subtitleSwitch).toHaveAttribute('aria-busy', 'false')
    await expect(subtitleSwitch.getBoundingClientRect().x).toBeCloseTo(bounds.x, 0)
    await expect(subtitleSwitch.getBoundingClientRect().y).toBeCloseTo(bounds.y, 0)

    finish(new Response('1\n00:00:00,000 --> 00:00:02,000\n新字幕'))
    await waitFor(() => expect(canvas.getByRole('status', { name: '设置状态' })).toHaveTextContent('字幕 远程字幕'))
    await expect(status).toHaveTextContent('已开启')
    await expect(subtitleSwitch).toBeChecked()
    await expect(panel.getByRole('button', { name: '使用 远程字幕' })).toHaveAttribute('aria-busy', 'false')
  }
  finally {
    finish(new Response('1\n00:00:00,000 --> 00:00:02,000\n新字幕'))
    window.fetch = originalFetch
  }
})

SubtitleDelayedSelection.test('keeps a subtitle load failure visible after switching to timing controls', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const originalFetch = window.fetch
  let fail!: (error: Error) => void
  const response = new Promise<Response>((_, reject) => {
    fail = reject
  })
  window.fetch = (...args) => String(args[0]).startsWith('blob:') ? response : originalFetch(...args)
  try {
    await selectSubtitle(canvasElement, '简体中文')
    const panel = await openSubtitlePanel(canvasElement)
    const remote = panel.getByRole('button', { name: '使用 远程字幕' })
    await userEvent.click(remote)
    await waitFor(() => expect(remote).toHaveAttribute('aria-busy', 'true'))
    await expect(panel.getByRole('status', { name: '字幕显示状态' })).toHaveTextContent('已开启')
    await expect(panel.getByRole('switch', { name: '显示字幕' })).toBeChecked()
    await userEvent.click(panel.getByRole('button', { name: '设置' }))
    await waitFor(() => expect(panel.getByRole('group', { name: '时间与显示' })).toBeVisible())
    fail(new Error('字幕请求失败'))
    await waitFor(() => expect(panel.getByRole('alert')).toBeVisible())
    await expect(panel.getByRole('alert')).toHaveTextContent('字幕加载失败')
    await expect(canvas.getByRole('status', { name: '设置状态' })).toHaveTextContent('字幕 简体中文')
    await expect(canvas.getByRole('complementary', { name: '字幕' })).toBeVisible()
  }
  finally {
    window.fetch = originalFetch
  }
})

Subtitles.test('opens the current timeline from the subtitle on the video', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const page = within(document.body)
  await selectSubtitle(canvasElement, '简体中文')
  const settings = await openSubtitlePanel(canvasElement)
  await userEvent.click(settings.getByRole('button', { name: '查看 简体中文' }))
  let panel = within(await page.findByRole('complementary', { name: '字幕预览' }))
  await userEvent.click(await panel.findByRole('button', { name: '跳转到 00:01:08.500' }))
  await userEvent.click(panel.getByRole('button', { name: '显示原文' }))
  const entry = await canvas.findByRole('button', { name: '查看字幕时间轴' })
  await userEvent.click(entry)
  panel = within(await page.findByRole('complementary', { name: '字幕预览' }))
  await expect(panel.getByRole('button', { name: '显示原文' })).toBeVisible()
  await expect(panel.getByText('点击此句跳转')).toBeVisible()
  await waitFor(() => expect(panel.getAllByRole('button', { name: '设置' })).toHaveLength(1))
  await userEvent.click(panel.getByRole('button', { name: '设置' }))
  await userEvent.click(entry)
  panel = within(await page.findByRole('complementary', { name: '字幕预览' }))
  await waitFor(() => expect(panel.getByText('点击此句跳转')).toBeVisible())
  await expect(canvas.getByLabelText('媒体状态')).toHaveTextContent('暂停 / 进度 68.5')
  await userEvent.keyboard('{Escape}')
  await expect(entry).toHaveFocus()
})

Subtitles.test('opens the current subtitle content directly from the header and restores focus', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const page = within(document.body)
  await selectSubtitle(canvasElement, '示例字幕 8')
  const entry = canvas.getByRole('button', { name: '查看字幕：示例字幕 8' })
  await userEvent.click(entry)
  const panel = within(await page.findByRole('complementary', { name: '字幕预览' }))
  await expect(await panel.findByText('示例', { exact: true })).toBeVisible()
  await expect(panel.getByRole('heading', { name: '示例字幕 8' })).toBeVisible()
  await expect(entry).toHaveAttribute('aria-expanded', 'true')
  await userEvent.click(panel.getByRole('button', { name: '返回字幕列表' }))
  const list = within(await page.findByRole('complementary', { name: '字幕' }))
  await expect(list.getByRole('button', { name: '使用 示例字幕 8' })).toHaveAttribute('aria-pressed', 'true')
  await expect(entry).toHaveAttribute('aria-expanded', 'false')
  await userEvent.click(entry)
  await expect(await page.findByRole('complementary', { name: '字幕预览' })).toBeVisible()
  await userEvent.keyboard('{Escape}')
  await waitFor(() => expect(entry).toHaveFocus())
})

Subtitles.test('keeps subtitle information in the header clear of expanded volume', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const page = within(document.body)
  const settings = await openSubtitlePanel(canvasElement)
  await userEvent.click(await settings.findByRole('button', { name: '使用 简体中文' }))
  await userEvent.keyboard('{Escape}')
  await waitFor(() => expect(canvas.queryByRole('complementary', { name: '字幕' })).not.toBeInTheDocument())
  await expect(page.queryByRole('dialog')).not.toBeInTheDocument()

  const details = canvas.getByRole('group', { name: '当前字幕' })
  await waitFor(() => expect(details).toBeVisible())
  const trigger = canvas.getByRole('button', { name: /^静音/ })
  const timeline = canvasElement.querySelector<HTMLElement>('[data-app-player-progress]')!
  /** 抽屉从无障碍树移除后，播放器宽度仍可能正在恢复。 */
  const viewport = timeline.closest<HTMLElement>('[data-app-player-viewport]')!
  await Promise.allSettled(viewport.getAnimations().map(animation => animation.finished))
  const before = timeline.getBoundingClientRect()
  await userEvent.hover(trigger)
  const slider = await canvas.findByRole('slider', { name: '音量' })
  await waitFor(() => expect(slider.getBoundingClientRect().height).toBeGreaterThan(80))
  await Promise.allSettled(canvasElement.getAnimations({ subtree: true }).map(animation => animation.finished))
  const bounds = slider.getBoundingClientRect()
  const info = details.getBoundingClientRect()
  const title = canvas.getByRole('heading', { name: '(1/184)示例视频.MP4' }).getBoundingClientRect()
  const tags = canvas.getByRole('button', { name: '编辑标签：精选' }).getBoundingClientRect()
  const subtitle = canvas.getByRole('group', { name: '当前字幕' }).getBoundingClientRect()
  const size = canvas.getByText('6.16 GB', { exact: true }).getBoundingClientRect()
  const star = canvas.getByRole('button', { name: '星标' }).getBoundingClientRect()
  const more = canvas.getByRole('button', { name: '更多文件操作' }).getBoundingClientRect()
  await expect(title.right).toBeLessThanOrEqual(size.left)
  await expect(size.right).toBeLessThan(star.left)
  await expect(star.right).toBeLessThan(more.left)
  await expect(size.top).toBeLessThan(title.bottom)
  await expect(size.bottom).toBeGreaterThan(title.top)

  const path = canvas.getByRole('link', { name: '视频' }).getBoundingClientRect()
  const caption = within(details).getByRole('img', { name: '字幕' }).getBoundingClientRect()
  await expect(path.top).toBeGreaterThanOrEqual(title.bottom)
  await expect(tags.top).toBeGreaterThanOrEqual(path.bottom)
  await expect(subtitle.top).toBeGreaterThanOrEqual(tags.bottom)
  await expect(canvas.queryByRole('img', { name: '目录' })).not.toBeInTheDocument()
  await expect(canvas.queryByRole('img', { name: '标签' })).not.toBeInTheDocument()
  await expect(caption.left).toBeCloseTo(title.left, 0)
  await expect(path.left).toBeCloseTo(title.left, 0)
  await expect(tags.left).toBeCloseTo(path.left, 0)
  await expect(within(details).getByTitle('简体中文').getBoundingClientRect().left).toBeGreaterThan(caption.right)
  await expect(within(details).queryByText('No.1 · SRT · 本地')).not.toBeInTheDocument()
  await expect(info.bottom).toBeLessThan(bounds.top)

  await userEvent.unhover(trigger)
  await userEvent.hover(slider)
  fireEvent.input(slider, { target: { value: '61' } })
  await waitFor(() => expect(canvas.getByRole('status', { name: '媒体状态' })).toHaveTextContent('音量 61'))
  await expect(details).toBeVisible()
  await expect(timeline.getBoundingClientRect().x).toBeCloseTo(before.x, 1)
  await expect(timeline.getBoundingClientRect().width).toBeCloseTo(before.width, 1)
  await userEvent.unhover(slider)
  await userEvent.hover(timeline)
  await Promise.allSettled(canvasElement.getAnimations({ subtree: true }).map(animation => animation.finished))
  await expect(details).toBeVisible()
})

Subtitles.test('adjusts subtitle timing independently and keeps display preferences across selections', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  await selectSubtitle(canvasElement, '简体中文')
  let panel = await openSubtitlePanel(canvasElement)
  await userEvent.click(panel.getByRole('button', { name: '设置' }))
  await panel.findByRole('group', { name: '时间与显示' })
  await waitFor(() => expect(panel.getByRole('button', { name: '恢复同步' })).toBeVisible())
  await expect(panel.getByRole('button', { name: '恢复同步' })).toBeDisabled()
  await expect(panel.getByRole('button', { name: '恢复显示默认设置' })).toBeVisible()
  await expect(panel.getByRole('button', { name: '恢复显示默认设置' })).toBeDisabled()
  await userEvent.click(panel.getByRole('button', { name: '延后 0.5 秒' }))
  await expect(panel.getByRole('status', { name: '字幕时间' })).toHaveTextContent('延后 0.5 秒')
  await expect(panel.getByRole('button', { name: '恢复同步' })).toBeEnabled()
  await expect(panel.getByRole('button', { name: '恢复显示默认设置' })).toBeDisabled()
  fireEvent.input(panel.getByRole('slider', { name: '字幕字体大小' }), { target: { value: '120' } })
  fireEvent.input(panel.getByRole('slider', { name: '字幕底部距离' }), { target: { value: '40' } })
  await expect(panel.getByRole('switch', { name: '描边' })).toBeChecked()
  await expect(canvas.getByRole('status', { name: '字幕显示偏好' })).toHaveTextContent('字体大小 120 / 底部距离 40 / 样式 outline')
  await expect(panel.getByRole('button', { name: '恢复同步' })).toBeEnabled()
  await expect(panel.getByRole('button', { name: '恢复显示默认设置' })).toBeEnabled()
  await userEvent.click(panel.getByRole('button', { name: '返回字幕列表' }))
  await userEvent.click(await panel.findByRole('button', { name: '使用 English' }))
  panel = await openSubtitlePanel(canvasElement)
  await userEvent.click(panel.getByRole('button', { name: '设置' }))
  await waitFor(() => expect(panel.getByRole('status', { name: '字幕时间' })).toHaveTextContent('与视频同步'))
  await expect(panel.getByRole('slider', { name: '字幕字体大小' })).toHaveValue('120')
  await userEvent.click(panel.getByRole('button', { name: '返回字幕列表' }))
  await userEvent.click(await panel.findByRole('button', { name: '使用 简体中文' }))
  panel = await openSubtitlePanel(canvasElement)
  await userEvent.click(panel.getByRole('button', { name: '设置' }))
  await waitFor(() => expect(panel.getByRole('status', { name: '字幕时间' })).toHaveTextContent('延后 0.5 秒'))
  await waitFor(() => expect(panel.getByRole('button', { name: '恢复同步' })).toBeVisible())
  await userEvent.click(panel.getByRole('button', { name: '恢复同步' }))
  await expect(panel.getByRole('status', { name: '字幕时间' })).toHaveTextContent('与视频同步')
  await expect(panel.getByRole('button', { name: '恢复同步' })).toBeVisible()
  await expect(panel.getByRole('button', { name: '恢复同步' })).toBeDisabled()
  await expect(panel.getByRole('button', { name: '恢复显示默认设置' })).toBeEnabled()
  await expect(canvas.getByRole('status', { name: '字幕显示偏好' })).toHaveTextContent('字体大小 120 / 底部距离 40 / 样式 outline')
  await expect(panel.getByRole('spinbutton', { name: '时间偏移（秒）' })).toHaveFocus()
})

Default.test('adds a local subtitle without search results and leaves failed imports recoverable', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const panel = await openSubtitlePanel(canvasElement)
  const file = await panel.findByLabelText('选择本地字幕文件')
  await userEvent.upload(file, new File(['没有台词时间'], '无效.srt', { type: 'text/plain' }))
  await expect(await panel.findByRole('alert')).toHaveTextContent('没有可显示的内容')
  await waitFor(() => expect(panel.getByRole('button', { name: '从本地选择' })).toHaveFocus())
  await expect(canvas.getByRole('status', { name: '设置状态' })).toHaveTextContent('字幕 关闭')
  await userEvent.upload(file, new File(['1\n00:00:00,000 --> 00:00:02,000\n手动添加的台词'], '我的字幕.srt', { type: 'text/plain' }))
  await waitFor(() => expect(canvas.getByRole('status', { name: '设置状态' })).toHaveTextContent('字幕 我的字幕.srt'))
  await expect(await panel.findByRole('button', { name: '使用 我的字幕.srt' })).toHaveAttribute('aria-pressed', 'true')
  await userEvent.click(panel.getByRole('button', { name: '查看 我的字幕.srt' }))
  const line = await canvas.findByText('手动添加的台词', { exact: true })
  await waitFor(() => expect(line).toBeVisible())
})

Subtitles.test('adds a subtitle chosen from the drive and returns to the list', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  await selectSubtitle(canvasElement, '简体中文')
  const panel = await openSubtitlePanel(canvasElement)
  await userEvent.click(await panel.findByRole('button', { name: '从网盘选择' }))
  const picker = within(await within(document.body).findByRole('dialog', { name: '选择网盘字幕' }))
  await expect(panel.queryByText('正在添加字幕…')).not.toBeInTheDocument()
  await userEvent.click(await picker.findByRole('button', { name: '选择此文件' }))
  await waitFor(() => expect(canvas.getByRole('status', { name: '设置状态' })).toHaveTextContent('字幕 网盘字幕.srt'))
  const returned = within(await within(document.body).findByRole('complementary', { name: '字幕' }))
  await expect(await returned.findByRole('button', { name: '使用 网盘字幕.srt' })).toHaveAttribute('aria-pressed', 'true')
})

Subtitles.test('controls subtitle background and outline independently and preserves their settings', async ({ canvasElement }) => {
  const panel = await openSubtitlePanel(canvasElement)
  await userEvent.click(panel.getByRole('button', { name: '设置' }))
  const background = panel.getByRole('switch', { name: '背景' })
  const outline = panel.getByRole('switch', { name: '描边' })
  await expect(background).not.toBeChecked()
  await expect(outline).toBeChecked()
  await userEvent.click(background.parentElement!)
  await expect(background).not.toBeChecked()
  await userEvent.click(outline.parentElement!)
  await expect(outline).toBeChecked()
  await userEvent.click(panel.getByText('背景', { exact: true }))
  await expect(background).toBeChecked()
  await expect(outline).toBeChecked()
  const color = panel.getByLabelText('背景颜色')
  await expect(color.compareDocumentPosition(background) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy()
  await expect(color.getBoundingClientRect().right).toBeCloseTo(color.parentElement!.getBoundingClientRect().right, 0)
  await expect(panel.getByRole('group', { name: '字体颜色' })).toBeInTheDocument()
  fireEvent.input(color, { target: { value: '#123456' } })
  fireEvent.input(panel.getByRole('slider', { name: '背景不透明度' }), { target: { value: '75' } })
  const preview = panel.getByText('这是一段字幕预览')
  await waitFor(() => expect(getComputedStyle(preview).backgroundColor).toBe('rgba(18, 52, 86, 0.75)'))
  await expect(getComputedStyle(preview).webkitTextStrokeWidth).not.toBe('0px')
  await userEvent.click(panel.getByText('描边', { exact: true }))
  await expect(outline).not.toBeChecked()
  await expect(getComputedStyle(preview).backgroundColor).toBe('rgba(18, 52, 86, 0.75)')
  await expect(getComputedStyle(preview).webkitTextStrokeWidth).toBe('0px')
  await userEvent.click(background)
  await expect(getComputedStyle(preview).backgroundColor).toBe('rgba(0, 0, 0, 0)')
  await userEvent.click(background)
  await expect(panel.getByLabelText('背景颜色')).toHaveValue('#123456')
  await expect(panel.getByRole('slider', { name: '背景不透明度' })).toHaveValue('75')
  await userEvent.click(outline)
  await userEvent.click(panel.getByRole('button', { name: '恢复显示默认设置' }))
  await expect(panel.getByRole('switch', { name: '背景' })).not.toBeChecked()
  await expect(panel.getByRole('switch', { name: '描边' })).toBeChecked()
  await expect(panel.getByRole('button', { name: '恢复显示默认设置' })).toBeDisabled()
})

Subtitles.test('sets an exact time offset and resets only the subtitle appearance', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  await selectSubtitle(canvasElement, '简体中文')
  const panel = await openSubtitlePanel(canvasElement)
  await userEvent.click(panel.getByRole('button', { name: '设置' }))
  const offset = await panel.findByRole('spinbutton', { name: '时间偏移（秒）' })
  await expect(panel.getByRole('button', { name: '恢复同步' })).toBeDisabled()
  await expect(panel.getByRole('button', { name: '恢复显示默认设置' })).toBeDisabled()
  await userEvent.clear(offset)
  await userEvent.type(offset, '10')
  await userEvent.keyboard('{Enter}')
  await expect(panel.getByRole('status', { name: '字幕时间' })).toHaveTextContent('延后 10.0 秒')
  await expect(panel.getByRole('button', { name: '延后 0.5 秒' })).toBeDisabled()
  await expect(panel.getByText('已达到延后上限（10 秒）。')).toBeVisible()
  await userEvent.clear(offset)
  await userEvent.type(offset, '-3.5')
  await userEvent.tab()
  await expect(panel.getByRole('status', { name: '字幕时间' })).toHaveTextContent('提前 3.5 秒')
  await expect(panel.getByRole('button', { name: '恢复同步' })).toBeEnabled()
  await expect(panel.getByRole('button', { name: '恢复显示默认设置' })).toBeDisabled()
  fireEvent.input(panel.getByRole('slider', { name: '字幕字体大小' }), { target: { value: '120' } })
  fireEvent.input(panel.getByRole('slider', { name: '字幕底部距离' }), { target: { value: '68' } })
  await expect(panel.getByRole('switch', { name: '描边' })).toBeChecked()
  await expect(panel.getByRole('button', { name: '恢复同步' })).toBeEnabled()
  await expect(panel.getByRole('button', { name: '恢复显示默认设置' })).toBeEnabled()
  await userEvent.click(panel.getByRole('button', { name: '恢复显示默认设置' }))
  await expect(canvas.getByRole('status', { name: '字幕显示偏好' })).toHaveTextContent('字体大小 100 / 底部距离 48 / 样式 outline')
  await expect(panel.getByRole('button', { name: '恢复显示默认设置' })).toBeVisible()
  await expect(panel.getByRole('button', { name: '恢复显示默认设置' })).toBeDisabled()
  await expect(panel.getByRole('switch', { name: '统一样式' })).toHaveFocus()
  await expect(panel.getByRole('button', { name: '恢复同步' })).toBeEnabled()
  await expect(panel.getByRole('status', { name: '字幕时间' })).toHaveTextContent('提前 3.5 秒')
  await expect(offset).toHaveValue(-3.5)
  await userEvent.clear(offset)
  await userEvent.tab()
  await expect(offset).toHaveValue(-3.5)
})

Subtitles.test('keeps keyboard focus inside settings and returns to the originating action', async ({ canvasElement }) => {
  const panel = await openSubtitlePanel(canvasElement)
  const action = panel.getByRole('button', { name: '设置' })
  action.focus()
  await userEvent.keyboard('{Enter}')
  await waitFor(() => expect(panel.getByRole('group', { name: '时间与显示' })).toBeVisible())
  await expect(within(document.body).getByRole('complementary', { name: '字幕' })).toContainElement(document.activeElement as HTMLElement)
  const files = panel.getByRole('button', { name: '返回字幕列表' })
  files.focus()
  await userEvent.keyboard('{Enter}')
  await waitFor(() => expect(panel.getByRole('button', { name: '设置' })).toHaveFocus())
  await expectSubtitlePageTransition(panel.getByRole('heading', { name: '字幕' }), 'back')
  await userEvent.click(panel.getByRole('button', { name: '在线搜索' }))
  const keyword = await panel.findByRole('textbox', { name: '字幕关键词' })
  await expect(keyword).toHaveFocus()
  await userEvent.clear(keyword)
  await userEvent.type(keyword, '新的片名{Enter}')
  await expect(await panel.findByRole('button', { name: '使用 新的片名.简体中文' })).toBeInTheDocument()
  await userEvent.click(panel.getByRole('button', { name: '返回字幕列表' }))
  await waitFor(() => expect(panel.getByRole('button', { name: '在线搜索' })).toHaveFocus())
  await userEvent.click(panel.getByRole('button', { name: '在线搜索' }))
  await expect(await panel.findByRole('textbox', { name: '字幕关键词' })).toHaveValue('新的片名')
  await waitFor(() => expect(panel.getByRole('button', { name: '使用 新的片名.简体中文' })).toBeInTheDocument())
})

Subtitles.test('returns from a cancelled drive picker to the subtitle sidebar on small screens', async ({ canvasElement }) => {
  const { page } = await import('vitest/browser')
  const original = { width: window.innerWidth, height: window.innerHeight }
  const canvas = within(canvasElement)
  const body = within(document.body)
  try {
    await page.viewport(390, 844)
    const panel = await openSubtitlePanel(canvasElement)
    await userEvent.click(await panel.findByRole('button', { name: '从网盘选择' }))
    const picker = within(await body.findByRole('dialog', { name: '选择网盘字幕' }))
    await userEvent.click(picker.getByRole('button', { name: '取消' }))
    await waitFor(() => expect(body.queryByRole('dialog', { name: '选择网盘字幕' })).not.toBeInTheDocument())
    const restored = within(await body.findByRole('complementary', { name: '字幕' }))
    await waitFor(() => expect(restored.getByRole('button', { name: '从网盘选择' })).toHaveFocus())
    await expect(restored.getByRole('heading', { name: '字幕' })).toBeVisible()
    await expect(restored.queryByRole('alert')).not.toBeInTheDocument()
    await expect(canvas.getByRole('status', { name: '设置状态' })).toHaveTextContent('字幕 关闭')
    await userEvent.click(restored.getByRole('button', { name: '关闭字幕面板' }))
  }
  finally {
    await page.viewport(original.width, original.height)
  }
})

Subtitles.test('restores focus after cancelling the desktop drive picker', async ({ canvasElement }) => {
  const panel = await openSubtitlePanel(canvasElement)
  const body = within(document.body)
  await userEvent.click(await panel.findByRole('button', { name: '从网盘选择' }))
  const picker = within(await body.findByRole('dialog', { name: '选择网盘字幕' }))
  await userEvent.click(picker.getByRole('button', { name: '取消' }))
  const restored = await body.findByRole('complementary', { name: '字幕' })
  await Promise.allSettled(restored.getAnimations({ subtree: true }).map(animation => animation.finished))
  await waitFor(() => expect(within(restored).getByRole('button', { name: '从网盘选择' })).toHaveFocus())
  await expect(within(restored).queryByRole('alert')).not.toBeInTheDocument()
})

Default.test('shows a selection hint without an add action when no subtitle is active', async ({ canvasElement }) => {
  const panel = await openSubtitlePanel(canvasElement)
  await expect(panel.queryByRole('button', { name: '关闭字幕' })).not.toBeInTheDocument()
  await expect(panel.queryByRole('button', { name: '查看当前内容' })).not.toBeInTheDocument()
  await userEvent.click(panel.getByRole('button', { name: '设置' }))
  await waitFor(() => expect(panel.getByText('请先选择字幕')).toBeVisible())
  await expect(panel.queryByRole('spinbutton', { name: '时间偏移（秒）' })).not.toBeInTheDocument()
  await expect(panel.queryByRole('status', { name: '字幕时间' })).not.toBeInTheDocument()
  await expect(panel.getByRole('switch', { name: '统一样式' })).toBeChecked()
  await expect(panel.getByRole('slider', { name: '字幕字体大小' })).toBeVisible()
  await expect(panel.getByRole('slider', { name: '字幕字体大小' })).toBeEnabled()
  const adjustments = within(panel.getByRole('group', { name: '时间与显示' }))
  await expect(adjustments.queryByRole('button', { name: /添加字幕|选择字幕/ })).not.toBeInTheDocument()
  await userEvent.click(panel.getByRole('button', { name: '返回字幕列表' }))
  await waitFor(() => expect(panel.getByRole('heading', { name: '字幕' })).toBeVisible())
})

Subtitles.test('returns to available subtitles from the inactive timing section', async ({ canvasElement }) => {
  const panel = await openSubtitlePanel(canvasElement)
  await userEvent.click(panel.getByRole('button', { name: '设置' }))
  await waitFor(() => expect(panel.getByText('请先选择字幕')).toBeVisible())
  await expect(panel.queryByRole('button', { name: '选择字幕' })).not.toBeInTheDocument()
  await userEvent.click(panel.getByRole('button', { name: '返回字幕列表' }))
  await userEvent.click(await panel.findByRole('button', { name: '使用 简体中文' }))
  await userEvent.click(panel.getByRole('button', { name: '设置' }))
  await expect(await panel.findByRole('spinbutton', { name: '时间偏移（秒）' })).toBeEnabled()
})

Subtitles.test('opens options from the header and returns to subtitle files with the keyboard', async ({ canvasElement }) => {
  const panel = await openSubtitlePanel(canvasElement)
  await expect(panel.queryByRole('tablist')).not.toBeInTheDocument()
  const options = panel.getByRole('button', { name: '设置' })
  const close = panel.getByRole('button', { name: '关闭字幕面板' })
  await expect(options.closest('header')).toBe(close.closest('header'))
  await expect(options.compareDocumentPosition(close) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  options.focus()
  await userEvent.keyboard('{Enter}')
  await expectSubtitlePageTransition(await panel.findByRole('heading', { name: '字幕设置' }), 'forward')
  await expect(panel.getByRole('region', { name: '字幕设置' })).toHaveFocus()
  await waitFor(() => expect(panel.queryByRole('group', { name: '添加字幕' })).not.toBeInTheDocument())
  const back = panel.getByRole('button', { name: '返回字幕列表' })
  back.focus()
  await userEvent.keyboard('{Enter}')
  await waitFor(() => expect(panel.getByRole('button', { name: '设置' })).toHaveFocus())
  await waitFor(() => expect(panel.getByRole('heading', { name: '字幕' })).toBeVisible())
  await expect(panel.getByRole('group', { name: '添加字幕' })).toBeVisible()
  await expect(within(canvasElement).getByRole('status', { name: '媒体状态' })).toHaveTextContent('暂停 / 进度 874')
})

Subtitles.test('opens timing controls at the top after leaving a scrolled subtitle list', async ({ canvasElement }) => {
  await selectSubtitle(canvasElement, '示例字幕 8')
  const panel = await openSubtitlePanel(canvasElement)
  await userEvent.click(panel.getByRole('button', { name: '设置' }))
  const heading = await panel.findByRole('heading', { name: '时间偏移' })
  await waitFor(() => expect(heading).toBeVisible())
  await expect(heading.getBoundingClientRect().top).toBeGreaterThanOrEqual(panel.getByRole('heading', { name: '字幕设置' }).closest('header')!.getBoundingClientRect().bottom)
})

export const SubtitleOnlineSearch = meta.story({ name: '在线搜索字幕', args: { subtitles: true, searchSession: true } })

SubtitleOnlineSearch.test('keeps online search open for IME Escape and closes after composition ends', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const panel = await openSubtitlePanel(canvasElement)
  await userEvent.click(panel.getByRole('button', { name: '在线搜索' }))
  const input = await panel.findByRole('textbox', { name: '字幕关键词' })
  await userEvent.click(panel.getByRole('button', { name: '搜索' }))
  const result = await panel.findByRole('button', { name: '使用 示例视频.简体中文' })
  await userEvent.click(input)

  for (const source of ['event', 'composition', 'keyCode']) {
    if (source !== 'event')
      input.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))
    if (source === 'keyCode')
      input.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }))
    const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true, isComposing: source === 'event', keyCode: source === 'keyCode' ? 229 : 27 })
    input.dispatchEvent(escape)
    await expect(escape.defaultPrevented).toBe(false)
    await expect(input).toBeInTheDocument()
    input.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }))
    input.dispatchEvent(new KeyboardEvent('keyup', { key: 'Escape', bubbles: true }))
  }

  await expect(input).toHaveValue('示例视频')
  await expect(input).toHaveFocus()
  await expect(result).toBeInTheDocument()
  await userEvent.keyboard('{Escape}')
  await waitFor(() => expect(canvas.queryByRole('complementary', { name: '字幕' })).not.toBeInTheDocument())
})

SubtitleOnlineSearch.test('clears the keyword without submitting or discarding results', async ({ canvasElement }) => {
  const panel = await openSubtitlePanel(canvasElement)
  await userEvent.click(panel.getByRole('button', { name: '在线搜索' }))
  const input = await panel.findByRole('textbox', { name: '字幕关键词' })
  await expect(panel.queryByText('字幕关键词')).not.toBeInTheDocument()
  await userEvent.click(panel.getByRole('button', { name: '搜索' }))
  await expect(await panel.findByRole('button', { name: '使用 示例视频.简体中文' })).toBeInTheDocument()
  await userEvent.click(panel.getByRole('button', { name: '清空搜索' }))
  await expect(input).toHaveValue('')
  await expect(input).toHaveFocus()
  await expect(panel.queryByRole('button', { name: '清空搜索' })).not.toBeInTheDocument()
  await expect(panel.getByRole('button', { name: '搜索' })).toBeDisabled()
  await expect(panel.getByRole('button', { name: '使用 示例视频.简体中文' })).toBeInTheDocument()
  await userEvent.type(input, '新片名')
  await userEvent.tab()
  await expect(panel.getByRole('button', { name: '清空搜索' })).toHaveFocus()
  await userEvent.keyboard('{Enter}')
  await expect(input).toHaveValue('')
  await expect(input).toHaveFocus()
})

SubtitleOnlineSearch.test('keeps the search session on source retry and clears it when changing videos', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  let panel = await openSubtitlePanel(canvasElement)
  await userEvent.click(panel.getByRole('button', { name: '在线搜索' }))
  const input = await panel.findByRole('textbox', { name: '字幕关键词' })
  await userEvent.clear(input)
  await userEvent.type(input, '我的搜索{Enter}')
  await expect(await panel.findByRole('button', { name: '使用 我的搜索.简体中文' })).toBeInTheDocument()
  await userEvent.click(canvas.getByRole('button', { name: '重新获取视频源' }))
  await waitFor(() => expect(canvas.queryByRole('complementary', { name: '字幕' })).not.toBeInTheDocument())
  panel = await openSubtitlePanel(canvasElement)
  await userEvent.click(panel.getByRole('button', { name: '在线搜索' }))
  await expect(await panel.findByRole('textbox', { name: '字幕关键词' })).toHaveValue('我的搜索')
  await waitFor(() => expect(panel.getByRole('button', { name: '使用 我的搜索.简体中文' })).toBeInTheDocument())
  await userEvent.click(canvas.getByRole('button', { name: '切换视频' }))
  await waitFor(() => expect(canvas.queryByRole('complementary', { name: '字幕' })).not.toBeInTheDocument())
  panel = await openSubtitlePanel(canvasElement)
  await userEvent.click(panel.getByRole('button', { name: '在线搜索' }))
  await expect(await panel.findByRole('textbox', { name: '字幕关键词' })).toHaveValue('下一集')
  await waitFor(() => expect(panel.queryAllByRole('listitem')).toHaveLength(0))
})

SubtitleOnlineSearch.test('searches by keyword, previews without switching, then explicitly uses the subtitle', async ({ canvasElement }) => {
  const { page } = await import('vitest/browser')
  const panel = await openSubtitlePanel(canvasElement)
  await userEvent.click(panel.getByRole('button', { name: '在线搜索' }))
  const input = await panel.findByRole('textbox', { name: '字幕关键词' })
  await expect(input).toHaveValue('示例视频')
  await userEvent.clear(input)
  await userEvent.type(input, '新片名{Enter}')
  const result = await panel.findByRole('button', { name: '查看 新片名.简体中文' })
  const use = panel.getByRole('button', { name: '使用 新片名.简体中文' })
  await expect(use).not.toBeVisible()
  await page.elementLocator(result).hover()
  await expect(use).toBeVisible()
  await userEvent.click(result)
  await expect(await panel.findByText('在线搜索的台词')).toBeVisible()
  await expect(within(canvasElement).getByRole('status', { name: '设置状态' })).not.toHaveTextContent('字幕 新片名.简体中文')
  await userEvent.click(panel.getByRole('button', { name: '搜索台词' }))
  await userEvent.type(panel.getByRole('textbox', { name: '搜索台词' }), '台词')
  await expect(panel.getByRole('status', { name: '搜索匹配数' })).toHaveTextContent('1 / 1')
  await userEvent.keyboard('{Escape}')
  await expect(panel.getByRole('heading', { name: '字幕内容' })).toBeVisible()
  await userEvent.click(panel.getByRole('button', { name: '返回搜索结果' }))
  await waitFor(() => expect(panel.getByRole('button', { name: '查看 新片名.简体中文' })).toHaveFocus())
  await userEvent.click(panel.getByRole('button', { name: '使用 新片名.简体中文' }))
  await waitFor(() => expect(within(canvasElement).getByRole('status', { name: '设置状态' })).toHaveTextContent('字幕 新片名.简体中文'))
  const selected = await panel.findByRole('button', { name: '使用 新片名.简体中文' })
  await expect(selected).toHaveAttribute('aria-pressed', 'true')
  await expect(selected).toHaveAttribute('aria-disabled', 'true')
  await expect(selected).toHaveTextContent('使用中')
  await expect(selected).toHaveFocus()
  await expect(panel.getByRole('heading', { name: '在线搜索' })).toBeVisible()
  await expect(input).toHaveValue('新片名')
})

SubtitleOnlineSearch.test('seeks from search previews before and after using the subtitle', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const panel = await openSubtitlePanel(canvasElement)
  await userEvent.click(panel.getByRole('button', { name: '在线搜索' }))
  await userEvent.click(panel.getByRole('button', { name: '搜索' }))
  await userEvent.click(await panel.findByRole('button', { name: '查看 示例视频.简体中文' }))
  const cue = await panel.findByRole('button', { name: '使用并跳转到 00:00:00.000' })
  await userEvent.click(cue)
  await waitFor(() => expect(canvas.getByRole('status', { name: '设置状态' })).toHaveTextContent('字幕 示例视频.简体中文'))
  await expect(canvas.getByRole('status', { name: '媒体状态' })).toHaveTextContent('进度 0')
  const current = await panel.findByRole('button', { name: '跳转到 00:00:00.000' })
  await expect(current.closest('li')).toHaveAttribute('aria-current', 'time')
  await expect(panel.getByRole('button', { name: '定位当前' })).toBeVisible()
  current.focus()
  await userEvent.keyboard('{Enter}')
  await expect(current.closest('li')).toHaveAttribute('aria-current', 'time')
})

SubtitleOnlineSearch.test('supports empty and partial results, keeps the keyword and restores entry focus', async ({ canvasElement }) => {
  const panel = await openSubtitlePanel(canvasElement)
  await userEvent.click(panel.getByRole('button', { name: '在线搜索' }))
  const input = await panel.findByRole('textbox', { name: '字幕关键词' })
  await userEvent.clear(input)
  await expect(panel.getByRole('button', { name: '搜索' })).toBeDisabled()
  await userEvent.type(input, '无结果{Enter}')
  await expect(await panel.findByText('未找到相关字幕')).toBeVisible()
  await userEvent.clear(input)
  await userEvent.type(input, '部分失败{Enter}')
  await expect(await panel.findByRole('button', { name: '使用 部分失败.简体中文' })).toBeInTheDocument()
  await expect(panel.queryByText('Subtitle Cat 暂时不可用')).not.toBeInTheDocument()
  await userEvent.click(panel.getByRole('button', { name: '查看字幕来源提示' }))
  await expect(within(document.body).getByRole('dialog', { name: '字幕来源提示' })).toHaveTextContent('来源 Subtitle Cat 暂时不可用')
  await userEvent.click(panel.getByRole('button', { name: '查看字幕来源提示' }))
  await expect(panel.queryByRole('alert')).not.toBeInTheDocument()
  await expect(panel.queryByRole('button', { name: '重试搜索' })).not.toBeInTheDocument()
  await userEvent.clear(input)
  await userEvent.type(input, '新的片名')
  await userEvent.click(panel.getByRole('button', { name: '搜索' }))
  await expect(await panel.findByRole('button', { name: '使用 新的片名.简体中文' })).toBeInTheDocument()
  await expect(input).toHaveValue('新的片名')
  await expect(panel.queryByText(/Subtitle Cat 暂时不可用/)).not.toBeInTheDocument()
  await userEvent.click(panel.getByRole('button', { name: '返回字幕列表' }))
  await waitFor(() => expect(panel.getByRole('button', { name: '在线搜索' })).toHaveFocus())
})

SubtitleOnlineSearch.test('stops pending searches and recovers from a failed search', async ({ canvasElement }) => {
  const panel = await openSubtitlePanel(canvasElement)
  await userEvent.click(panel.getByRole('button', { name: '在线搜索' }))
  const input = await panel.findByRole('textbox', { name: '字幕关键词' })
  await userEvent.clear(input)
  await userEvent.type(input, '等待{Enter}')
  await waitFor(() => expect(panel.getByText('正在搜索…')).toBeVisible())
  await expect(canvasElement.querySelector('[data-ui-progress]')).toBeInTheDocument()
  await userEvent.click(panel.getByRole('button', { name: '停止搜索' }))
  await expect(await panel.findByText(/搜索已停止/)).toBeVisible()
  await userEvent.click(panel.getByRole('button', { name: '搜索' }))
  await expect(await panel.findByRole('status', { name: '正在搜索' })).toBeInTheDocument()
  await expect(panel.queryByText('正在搜索…')).not.toBeInTheDocument()
  await userEvent.click(panel.getByRole('button', { name: '停止搜索' }))
  await userEvent.clear(input)
  await userEvent.type(input, '失败{Enter}')
  await expect(await panel.findByRole('alert')).toHaveTextContent('搜索暂时不可用')
  await expect(panel.queryByRole('button', { name: '重试搜索' })).not.toBeInTheDocument()
  await expect(panel.getByRole('button', { name: '搜索' })).toBeEnabled()
  await userEvent.clear(input)
  await userEvent.type(input, '恢复')
  await userEvent.click(panel.getByRole('button', { name: '搜索' }))
  await expect(await panel.findByRole('button', { name: '使用 恢复.简体中文' })).toBeInTheDocument()
  await expect(panel.queryByRole('alert')).not.toBeInTheDocument()
})

SubtitleOnlineSearch.test('keeps the playing subtitle when search content is invalid and can apply from preview', async ({ canvasElement }) => {
  const panel = await openSubtitlePanel(canvasElement)
  await userEvent.click(panel.getByRole('button', { name: '使用 简体中文', pressed: false }))
  await userEvent.click(panel.getByRole('button', { name: '在线搜索' }))
  const input = await panel.findByRole('textbox', { name: '字幕关键词' })
  await userEvent.clear(input)
  await userEvent.type(input, '无效{Enter}')
  await userEvent.click(await panel.findByRole('button', { name: '使用 无效.简体中文' }))
  const warning = await panel.findByRole('button', { name: '查看 无效.简体中文 不可用原因' })
  await expect(panel.queryByRole('button', { name: '使用 无效.简体中文' })).not.toBeInTheDocument()
  await userEvent.click(warning)
  await expect(within(document.body).getByRole('dialog', { name: '无效.简体中文 不可用原因' })).toHaveTextContent('没有可显示的内容')
  await userEvent.click(warning)
  await expect(within(canvasElement).getByRole('status', { name: '设置状态' })).toHaveTextContent('字幕 简体中文')
  await userEvent.clear(input)
  await userEvent.type(input, '有效{Enter}')
  await expect(panel.queryByRole('alert')).not.toBeInTheDocument()
  await userEvent.click(await panel.findByRole('button', { name: '查看 有效.简体中文' }))
  await userEvent.click(await panel.findByRole('button', { name: '使用此字幕' }))
  await waitFor(() => expect(within(canvasElement).getByRole('status', { name: '设置状态' })).toHaveTextContent('字幕 有效.简体中文'))
  await expect(panel.getByRole('heading', { name: '有效.简体中文' })).toBeVisible()
  await expect(panel.getByRole('button', { name: '使用中' })).toHaveAttribute('aria-disabled', 'true')
  await userEvent.click(panel.getByRole('button', { name: '返回搜索结果' }))
  await expect(await panel.findByRole('button', { name: '使用 有效.简体中文' })).toHaveAttribute('aria-pressed', 'true')
})

export const SubtitleVirtualLists = meta.story({ name: '大量字幕与搜索结果', args: { subtitles: true, virtualMany: true } })

SubtitleVirtualLists.test('virtualizes both lists and restores the selected result after preview', async ({ canvasElement }) => {
  const panel = await openSubtitlePanel(canvasElement)
  const scrollParent = (element: HTMLElement) => {
    let parent = element.parentElement
    while (parent && !['auto', 'scroll'].includes(getComputedStyle(parent).overflowY))
      parent = parent.parentElement
    if (!parent)
      throw new Error('字幕列表缺少滚动容器')
    return parent
  }
  const first = await panel.findByRole('button', { name: '查看 简体中文' })
  const list = first.closest('ul')!
  await expect(within(list).getAllByRole('listitem').length).toBeLessThan(50)
  const listRows = within(list).getAllByRole('listitem')
  const boundary = listRows[listRows.length - 1]!
  const nextIndex = Number(boundary.getAttribute('aria-posinset')) + 1
  within(boundary).getByRole('button', { name: /^使用 / }).focus()
  await userEvent.keyboard('{Tab}')
  await waitFor(() => expect(document.activeElement?.closest('li')).toHaveAttribute('aria-posinset', String(nextIndex)))
  const listScroll = scrollParent(list)
  listScroll.scrollTo({ top: listScroll.scrollHeight, behavior: 'instant' })
  const last = await panel.findByRole('button', { name: '查看 示例字幕 302' })
  await expect(last.closest('li')).toHaveAttribute('aria-setsize', '302')
  await userEvent.click(last)
  await userEvent.click(panel.getByRole('button', { name: '返回字幕列表' }))
  await waitFor(() => expect(panel.getByRole('button', { name: '查看 示例字幕 302' })).toHaveFocus())
  await userEvent.click(panel.getByRole('button', { name: '在线搜索' }))
  await userEvent.click(panel.getByRole('button', { name: '搜索' }))
  const result = await panel.findByRole('button', { name: '查看 搜索字幕 1' })
  const results = result.closest('ul')!
  await expect(within(results).getAllByRole('listitem').length).toBeLessThan(50)
  const resultRows = within(results).getAllByRole('listitem')
  const resultBoundary = resultRows[resultRows.length - 1]!
  const nextResultIndex = Number(resultBoundary.getAttribute('aria-posinset')) + 1
  within(resultBoundary).getByRole('button', { name: /^使用 / }).focus()
  await userEvent.keyboard('{Tab}')
  await waitFor(() => expect(document.activeElement?.closest('li')).toHaveAttribute('aria-posinset', String(nextResultIndex)))
  const resultScroll = scrollParent(results)
  resultScroll.scrollTo({ top: resultScroll.scrollHeight, behavior: 'instant' })
  const lastResult = await panel.findByRole('button', { name: '查看 搜索字幕 300' })
  await expect(lastResult.closest('li')).toHaveAttribute('aria-setsize', '300')
  const offset = resultScroll.scrollTop
  await userEvent.click(lastResult)
  await userEvent.click(panel.getByRole('button', { name: '返回搜索结果' }))
  await waitFor(() => expect(panel.getByRole('button', { name: '查看 搜索字幕 300' })).toHaveFocus())
  await expect(scrollParent(panel.getByRole('button', { name: '查看 搜索字幕 300' }).closest('ul')!).scrollTop).toBeCloseTo(offset, 0)
})

export const SubtitleSearchOverflow = meta.story({ name: '在线搜索多条长标题', args: { subtitles: true, searchOverflow: true } })

SubtitleSearchOverflow.test('keeps subtitle row height stable while hovering', async ({ canvasElement }) => {
  const { page } = await import('vitest/browser')
  const panel = await openSubtitlePanel(canvasElement)
  const title = '34988241AA053A6EFD9E0F1E43B9EBB78192094E'
  const checkRow = async (button: HTMLElement, shortButton: HTMLElement, heading: HTMLElement) => {
    const row = button.closest('li')!
    await page.elementLocator(heading).hover()
    const height = row.getBoundingClientRect().height
    await expect(height).toBeCloseTo(shortButton.closest('li')!.getBoundingClientRect().height, 0)
    await expect(button.getBoundingClientRect().height).toBeCloseTo(shortButton.getBoundingClientRect().height, 0)
    await page.elementLocator(button).hover()
    await expect(row.getBoundingClientRect().height).toBeCloseTo(height, 0)
  }
  await checkRow(panel.getByRole('button', { name: `查看 ${title}` }), panel.getByRole('button', { name: '查看 English' }), panel.getByRole('heading', { name: '字幕' }))
  await userEvent.click(panel.getByRole('button', { name: '在线搜索' }))
  await userEvent.click(await panel.findByRole('button', { name: '搜索' }))
  const result = await panel.findByRole('button', { name: `查看 ${title}` })
  await checkRow(result, panel.getByRole('button', { name: `查看 ${onlineSubtitleTitles[4]}` }), panel.getByRole('heading', { name: '在线搜索' }))
})

SubtitleSearchOverflow.test('keeps long subtitle metadata and header actions usable on narrow screens', async ({ canvasElement }) => {
  const { page } = await import('vitest/browser')
  const original = { width: window.innerWidth, height: window.innerHeight }
  try {
    await page.viewport(320, 844)
    const panel = await openSubtitlePanel(canvasElement)
    await userEvent.click(panel.getByRole('button', { name: '在线搜索' }))
    await userEvent.click(await panel.findByRole('button', { name: '搜索' }))
    await userEvent.click(await panel.findByRole('button', { name: `查看 ${onlineSubtitleTitles[1]}` }))
    const heading = await panel.findByRole('heading', { name: onlineSubtitleTitles[1] })
    const header = panel.getByRole('heading', { name: '字幕内容' }).closest('header')!
    const details = heading.parentElement!
    await waitFor(() => expect(heading).toBeVisible())
    await expect(within(details).getByText('SRT')).toBeVisible()
    const source = within(details).getByText('Subtitle Cat')
    await expect(source).toBeVisible()
    await expect(source.scrollWidth).toBeLessThanOrEqual(source.clientWidth + 1)
    const back = within(header).getByRole('button', { name: '返回搜索结果' })
    const close = within(header).getByRole('button', { name: '关闭字幕内容面板' })
    await expect(back.getBoundingClientRect().right).toBeLessThan(close.getBoundingClientRect().left)
    await expect(details.scrollWidth).toBeLessThanOrEqual(details.clientWidth + 1)
    await expect(header.scrollWidth).toBeLessThanOrEqual(header.clientWidth + 1)
  }
  finally {
    await page.viewport(original.width, original.height)
  }
})

SubtitleSearchOverflow.test('keeps long search results readable and every action reachable at desktop and narrow widths', async ({ canvasElement }) => {
  const { page } = await import('vitest/browser')
  const original = { width: window.innerWidth, height: window.innerHeight }
  try {
    for (const width of [1280, 390, 320]) {
      await page.viewport(width, 844)
      const panel = await openSubtitlePanel(canvasElement)
      await userEvent.click(panel.getByRole('button', { name: '在线搜索' }))
      await userEvent.click(await panel.findByRole('button', { name: '搜索' }))
      await waitFor(() => expect(panel.getAllByRole('listitem')).toHaveLength(onlineSubtitleTitles.length))
      const items = panel.getAllByRole('listitem')
      const sidebar = within(canvasElement).getByRole('complementary', { name: '字幕' })
      await waitFor(() => {
        expect(sidebar.scrollWidth).toBeLessThanOrEqual(sidebar.clientWidth + 1)
        for (const item of items) {
          expect(item.scrollWidth).toBeLessThanOrEqual(item.clientWidth + 1)
          const bounds = item.getBoundingClientRect()
          for (const button of within(item).getAllByRole('button')) {
            const action = button.getBoundingClientRect()
            expect(action.left).toBeGreaterThanOrEqual(bounds.left)
            expect(action.right).toBeLessThanOrEqual(bounds.right + 1)
          }
        }
      })
      const last = within(items[items.length - 1]).getByRole('button', { name: `查看 ${onlineSubtitleTitles[onlineSubtitleTitles.length - 1]}` })
      await userEvent.click(last)
      await expect(await panel.findByText('第 6 份字幕的台词')).toBeVisible()
      await userEvent.click(panel.getByRole('button', { name: '返回搜索结果' }))
      await waitFor(() => expect(panel.getByRole('button', { name: `查看 ${onlineSubtitleTitles[onlineSubtitleTitles.length - 1]}` })).toHaveFocus())
      const results = panel.getByRole('button', { name: `查看 ${onlineSubtitleTitles[onlineSubtitleTitles.length - 1]}` }).closest('ul')!.parentElement!
      const scrollTop = results.scrollTop
      await userEvent.click(panel.getByRole('button', { name: '返回字幕列表' }))
      await userEvent.click(await panel.findByRole('button', { name: '在线搜索' }))
      const restoredLast = await panel.findByRole('button', { name: `查看 ${onlineSubtitleTitles[onlineSubtitleTitles.length - 1]}` })
      await waitFor(() => expect(restoredLast.closest('ul')!.parentElement!.scrollTop).toBeCloseTo(scrollTop, 0))
      await page.elementLocator(restoredLast.closest('li')!).hover()
      await waitFor(() => expect(restoredLast).toBeVisible())
      await userEvent.click(await panel.findByRole('button', { name: '关闭字幕面板' }))
      await waitFor(() => expect(within(canvasElement).queryByRole('complementary', { name: '字幕' })).not.toBeInTheDocument())
    }
  }
  finally {
    await page.viewport(original.width, original.height)
  }
})

Default.test('opens playback preferences from the last entry in more', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const page = within(document.body)
  await userEvent.click(canvas.getByRole('button', { name: '更多' }))
  const dialog = await page.findByRole('dialog', { name: '播放器更多设置' })
  const buttons = within(dialog).getAllByRole('button')
  await expect(buttons[buttons.length - 1]).toHaveAccessibleName('播放偏好')
  await userEvent.click(within(dialog).getByRole('button', { name: '播放偏好' }))
  await waitFor(() => expect(page.queryByRole('dialog', { name: '播放器更多设置' })).not.toBeInTheDocument())
  await expect(canvas.getByLabelText('偏好入口')).toHaveTextContent('play')
})

Subtitles.test('selects preset outline styles and keeps the choice across modes', async ({ canvasElement }) => {
  const panel = await openSubtitlePanel(canvasElement)
  await userEvent.click(panel.getByRole('button', { name: '设置' }))
  await expect(panel.getByRole('radio', { name: '经典' })).toBeChecked()
  await expect(panel.getByRole('group', { name: '描边风格' }).querySelectorAll('input')).toHaveLength(4)
  const preview = panel.getByText('这是一段字幕预览')
  const effects = new Set<string>()
  for (const name of ['经典', '柔和', '漫画', '立体']) {
    await userEvent.click(panel.getByRole('radio', { name }))
    await expect(panel.getByRole('radio', { name })).toBeChecked()
    const style = getComputedStyle(preview)
    effects.add(`${style.webkitTextStroke} / ${style.textShadow}`)
  }
  await expect(effects.size).toBe(4)
  await expect(panel.getAllByRole('slider')).toHaveLength(2)
  await userEvent.click(panel.getByRole('switch', { name: '描边' }))
  await expect(panel.queryByRole('radio', { name: '立体' })).not.toBeInTheDocument()
  await userEvent.click(panel.getByRole('switch', { name: '描边' }))
  await expect(panel.getByRole('radio', { name: '立体' })).toBeChecked()
  const classic = panel.getByRole('radio', { name: '经典' })
  classic.focus()
  await userEvent.keyboard(' ')
  await expect(classic).toBeChecked()
  await expect(panel.getByRole('button', { name: '恢复显示默认设置' })).toBeDisabled()
})

Subtitles.test('opens options from subtitle reading and returns to the same content', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  await selectSubtitle(canvasElement, '简体中文')
  const panel = await openSubtitlePanel(canvasElement)
  await userEvent.click(panel.getByRole('button', { name: '查看 English' }))
  const reading = within(await canvas.findByRole('complementary', { name: '字幕预览' }))
  await expectSubtitlePageTransition(reading.getByRole('heading', { name: 'English' }), 'forward')
  await userEvent.click(reading.getByRole('button', { name: '显示原文' }))
  await userEvent.click(reading.getByRole('button', { name: '设置' }))
  await expectSubtitlePageTransition(await canvas.findByRole('heading', { name: '字幕设置' }), 'forward')
  await expect(canvas.getByRole('spinbutton', { name: '时间偏移（秒）' })).toHaveAccessibleDescription('仅修改使用中的字幕')
  await expect(canvas.getByRole('status', { name: '字幕时间' })).toBeVisible()
  await userEvent.click(canvas.getByRole('button', { name: '延后 0.5 秒' }))
  await expect(canvas.getByRole('status', { name: '字幕时间' })).toHaveTextContent('延后 0.5 秒')
  await expect(canvas.getByRole('status', { name: '设置状态' })).toHaveTextContent('字幕 简体中文')
  await userEvent.click(canvas.getByRole('radio', { name: '漫画' }))
  await userEvent.click(canvas.getByRole('button', { name: '返回字幕内容' }))
  await expectSubtitlePageTransition(await canvas.findByRole('heading', { name: 'English' }), 'back')
  await waitFor(() => expect(canvas.getByRole('button', { name: '设置' })).toHaveFocus())
  await expect(canvas.getByRole('button', { name: '显示时间轴' })).toBeVisible()
  await userEvent.click(canvas.getByRole('button', { name: '设置' }))
  await expect(canvas.getByRole('radio', { name: '漫画' })).toBeChecked()
  await userEvent.click(canvas.getByRole('button', { name: '返回字幕内容' }))
  await waitFor(() => expect(canvas.getByRole('button', { name: '设置' })).toHaveFocus())
  await userEvent.click(canvas.getByRole('button', { name: '返回字幕列表' }))
  await waitFor(() => expect(canvas.getByRole('button', { name: '查看 English' })).toHaveFocus())
})

Subtitles.test('chooses six subtitle color presets without a custom picker', async ({ canvasElement }) => {
  const panel = await openSubtitlePanel(canvasElement)
  await userEvent.click(panel.getByRole('button', { name: '设置' }))
  const colors = within(panel.getByRole('group', { name: '字幕颜色' }))
  await expect(colors.getAllByRole('radio')).toHaveLength(6)
  await expect(panel.queryByText('自定义', { exact: true })).not.toBeInTheDocument()
  const preview = panel.getByText('这是一段字幕预览')
  for (const [name, rgb] of [
    ['黄色', '255, 218, 68'],
    ['青色', '69, 214, 232'],
    ['绿色', '112, 214, 91'],
    ['红色', '240, 107, 101'],
    ['紫色', '181, 138, 232'],
    ['白色', '255, 255, 255'],
  ]) {
    await userEvent.click(colors.getByRole('radio', { name }))
    await expect(colors.getByRole('radio', { name })).toBeChecked()
    await waitFor(() => expect(getComputedStyle(preview).color).toBe(`rgb(${rgb})`))
    await expect(panel.getByRole('radio', { name: '经典' })).toBeChecked()
  }
  colors.getByRole('radio', { name: '白色' }).focus()
  await userEvent.keyboard('{ArrowRight}')
  await expect(colors.getByRole('radio', { name: '黄色' })).toBeChecked()
})

export const TaskActions = meta.story({
  name: '进度条上方小号任务按钮组',
  args: { taskActions: true },
})

TaskActions.test('keeps the shared small task capsule above the progress bar and aligned right', async ({ canvasElement }) => {
  const { page } = await import('vitest/browser')
  const original = { width: window.innerWidth, height: window.innerHeight }
  const canvas = within(canvasElement)
  const group = canvas.getByRole('group', { name: '文件任务操作' })
  const progress = canvasElement.querySelector<HTMLElement>('[data-app-player-progress]')!
  const surface = group.querySelector<HTMLElement>('.x-player-control-surface')!
  try {
    for (const width of [1200, 390]) {
      await page.viewport(width, 844)
      await expect(group.querySelectorAll('.x-player-control-surface')).toHaveLength(1)
      await expect(group.getBoundingClientRect().bottom).toBeLessThanOrEqual(progress.getBoundingClientRect().top)
      await waitFor(() => expect(surface.getBoundingClientRect().right).toBeCloseTo(progress.getBoundingClientRect().right, 0))
      await expect(surface.getBoundingClientRect().height).toBeLessThanOrEqual(36)
      await expect(Number.parseFloat(getComputedStyle(surface).borderTopLeftRadius)).toBeGreaterThanOrEqual(surface.getBoundingClientRect().height / 2)
      for (const label of ['磁力下载', '打开离线任务', '打开上传任务']) {
        const button = within(group).getByRole('button', { name: label })
        await expect(button.getBoundingClientRect().width).toBe(32)
        await expect(button.getBoundingClientRect().height).toBe(32)
      }
    }
    await userEvent.click(within(group).getByRole('button', { name: '打开离线任务' }))
    await expect(canvas.getByLabelText('任务入口')).toHaveTextContent('离线任务')
    await userEvent.click(within(group).getByRole('button', { name: '打开上传任务' }))
    await expect(canvas.getByLabelText('任务入口')).toHaveTextContent('上传任务')
  }
  finally {
    await page.viewport(original.width, original.height)
  }
})
