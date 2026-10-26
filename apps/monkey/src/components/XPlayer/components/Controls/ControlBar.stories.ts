import type { PlayerContext } from '../../hooks/usePlayerProvide'
import type { VideoSource, XPlayerProps } from '../../types'
import { PopupHost } from '@115master/ui'
import { expect, fireEvent, userEvent, waitFor, within } from 'storybook/test'
import { getCurrentInstance, reactive, ref, shallowReactive, shallowRef } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import BackButton from '@/pages/video/components/BackButton.vue'
import HeaderTags from '@/pages/video/components/HeaderInfo/HeaderTags.vue'
import HeaderInfo from '@/pages/video/components/HeaderInfo/index.vue'
import preview from '../../../../../.storybook/preview'
import { PlayerCoreType } from '../../hooks/playerCore/types'
import { usePlayerProvide } from '../../hooks/usePlayerProvide'
import PlayAnimation from '../PlayAnimation/index.vue'
import PlayerViewport from '../PlayerViewport.vue'
import ControlBar from './ControlBar.vue'
import ControlHeader from './ControlHeader.vue'
import ControlMask from './ControlMask.vue'
import Controls from './index.vue'

const meta = preview.type<{ args: { suspended: boolean, subtitles: boolean, qualities: boolean } }>().meta({
  title: 'UI/XPlayer/ControlBar',
  component: ControlBar,
  tags: ['autodocs', 'test'],
  args: { suspended: false, subtitles: false, qualities: false },
  parameters: {
    controls: { disable: true },
    docs: {
      description: {
        component: '单行播放器控制栏。音量胶囊向上扩展，更多设置在按钮上方的同一面板内切换，进度条的位置和长度保持稳定。',
      },
    },
  },
  render: args => ({
    components: { BackButton, HeaderInfo, HeaderTags, ControlBar, ControlHeader, ControlMask, Controls, PopupHost, PlayAnimation, PlayerViewport },
    setup() {
      const router = createRouter({
        history: createMemoryHistory(),
        routes: [
          { path: '/', component: { render: () => null } },
          { path: '/drive/:cid?', name: 'drive', component: { render: () => null } },
        ],
      })
      getCurrentInstance()?.appContext.app.use(router)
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
              ...Array.from({ length: 6 }, (_, index) => ({ id: `sample-${index}`, label: index === 0 ? '示例影片.2026.1080p.简体中文字幕' : `示例字幕 ${index + 3}`, srclang: 'zh', kind: 'subtitles' as const, format: 'srt', source: 'Thunder', raw: new Blob(['1\n00:00:00,000 --> 00:00:01,000\n示例']) })),
            ]
          : []),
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
      const ctx = usePlayerProvide({ rootRef: root, playerElementRef: root }, props, (event, value) => {
        if (event === 'update:disabledHDR' && typeof value === 'boolean')
          props.disabledHDR = value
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
        seek: async (time: number) => { core.currentTime = time },
        pause: async () => { core.paused = true },
        init: async () => {},
        load: async () => {},
        destroy: async () => {},
      })
      ctx.playerCore.value = core as unknown as NonNullable<PlayerContext['playerCore']['value']>
      ctx.driver.switchDriver = async () => {}
      function active(value: boolean) {
        ctx.popupActive.value = value
        ctx.controls.setHasOpenPopup(value)
        ctx.controls.setDisabledHideOnMouseLeave(value)
      }
      return { root, core, active, ctx, file, playlist }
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
                <template #details><HeaderTags :file-info="file" :playlist="playlist" /></template>
                <template #right><span class="text-sm text-white/60">播放器</span></template>
              </ControlHeader>
              <ControlMask />
              <ControlBar />
            </Controls>
          </PlayerViewport>
        </PopupHost>
        <output aria-label="媒体状态" class="px-6 pb-6 text-neutral-content">音量 {{ core.volume }} / {{ core.isSuspended ? '待恢复' : core.muted ? '静音' : '有声' }} / 音轨 {{ core.audioStreamId }} / {{ core.paused ? '暂停' : '播放' }} / 进度 {{ core.currentTime }}</output>
        <output aria-label="设置状态" class="sr-only">倍速 {{ ctx.playbackRate.current.value }} / 字幕 {{ ctx.subtitles.current.value?.label ?? '关闭' }}</output>
      </div>
    `,
  }),
})

export const Default = meta.story({ name: '固定布局' })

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
  await expect(settings.getByRole('button', { name: '字幕' })).toBeDisabled()
  await expect(settings.getByRole('button', { name: '字幕' })).toHaveTextContent('未找到字幕')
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
  await userEvent.click(trigger)

  const reopened = within(await page.findByRole('menu', { name: '画质' }))
  await expect(reopened.getByRole('menuitemradio', { name: '720P' })).toHaveAttribute('aria-checked', 'true')
  await expect(reopened.getByRole('menuitemradio', { name: 'Ultra' })).toHaveAttribute('aria-checked', 'false')
  await userEvent.keyboard('{Escape}')

  await waitFor(() => expect(page.queryByRole('menu', { name: '画质' })).not.toBeInTheDocument())
  await expect(trigger).toHaveAttribute('aria-expanded', 'false')
  await expect(trigger).toHaveFocus()
})

export const Subtitles = meta.story({ name: '字幕与倍速', args: { subtitles: true } })

Subtitles.test('seeks and uses the previewed subtitle while highlighting the current cue and preserving playback', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const documentPage = within(document.body)
  await userEvent.click(canvas.getByRole('button', { name: '更多' }))
  const settings = within(await documentPage.findByRole('dialog', { name: '播放器更多设置' }))
  await userEvent.click(settings.getByRole('button', { name: '字幕' }))
  await userEvent.click(await settings.findByRole('button', { name: '简体中文' }))
  const view = settings.getByRole('button', { name: '查看 English' })
  view.focus()
  await userEvent.keyboard('{Enter}')
  const panel = await canvas.findByRole('complementary', { name: '字幕预览' })
  const preview = within(panel)
  const english = await preview.findByRole('button', { name: /^跳转到 00:01:12\.040/ })
  await userEvent.click(english)
  await expect(canvas.getByRole('status', { name: '媒体状态' })).toHaveTextContent('暂停 / 进度 72.04')
  await expect(canvas.getByRole('status', { name: '设置状态' })).toHaveTextContent('字幕 English')
  await expect(english).toHaveAttribute('aria-current', 'time')
  await expect(preview.getByRole('button', { name: '使用中' })).toBeDisabled()
  await expect(preview.getByRole('combobox', { name: '选择要预览的字幕' })).toHaveDisplayValue('English')
  await expect(panel).toBeVisible()

  await userEvent.click(canvas.getByRole('button', { name: '播放/暂停Space' }))
  await userEvent.selectOptions(preview.getByRole('combobox', { name: '选择要预览的字幕' }), 'zh')
  const chinese = await preview.findByRole('button', { name: /^跳转到 00:01:08\.500/ })
  chinese.focus()
  await userEvent.keyboard('{Enter}')
  await expect(canvas.getByRole('status', { name: '媒体状态' })).toHaveTextContent('播放 / 进度 68.5')
  await expect(chinese).toHaveAttribute('aria-current', 'time')
  await expect(canvas.getByRole('status', { name: '设置状态' })).toHaveTextContent('字幕 简体中文')
  await expect(panel).toBeVisible()
})

Subtitles.test('previews beside the video without applying, seeking or pausing and returns to the same subtitle action', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const page = within(document.body)
  const viewport = canvasElement.querySelector<HTMLElement>('[data-app-player-viewport]')!
  const initialWidth = viewport.getBoundingClientRect().width
  await userEvent.click(canvas.getByRole('button', { name: '更多' }))
  const settings = within(await page.findByRole('dialog', { name: '播放器更多设置' }))
  await userEvent.click(settings.getByRole('button', { name: '字幕' }))
  await userEvent.click(await settings.findByRole('button', { name: '简体中文' }))
  const view = settings.getByRole('button', { name: '查看 示例字幕 8' })
  view.focus()
  await userEvent.keyboard('{Enter}')

  const preview = within(await canvas.findByRole('complementary', { name: '字幕预览' }))
  await preview.findByText('示例', { exact: true })
  await expect(page.queryByRole('dialog', { name: '播放器更多设置' })).not.toBeInTheDocument()
  await expect(canvas.getByRole('status', { name: '设置状态' })).toHaveTextContent('字幕 简体中文')
  await expect(canvas.getByRole('status', { name: '媒体状态' })).toHaveTextContent('暂停 / 进度 874')
  await expect(preview.getByRole('button', { name: '关闭字幕预览' })).toHaveFocus()
  await expect(viewport.getBoundingClientRect().width).toBeLessThan(initialWidth)
  await expect(canvas.getByRole('complementary', { name: '字幕预览' }).getBoundingClientRect().left).toBeGreaterThanOrEqual(viewport.getBoundingClientRect().right)

  const text = preview.getByText('示例', { exact: true })
  const fullscreen = document.fullscreenElement
  await userEvent.click(text)
  await userEvent.dblClick(text)
  await expect(fireEvent.contextMenu(text)).toBe(true)
  fireEvent.wheel(text, { deltaY: 120 })
  await expect(document.fullscreenElement).toBe(fullscreen)
  await expect(page.queryByRole('menu', { name: '播放器操作' })).not.toBeInTheDocument()
  await expect(canvas.getByRole('status', { name: '媒体状态' })).toHaveTextContent('音量 60 / 有声 / 音轨 1 / 暂停 / 进度 0')
  await expect(canvas.getByRole('status', { name: '设置状态' })).toHaveTextContent('倍速 1 / 字幕 简体中文')

  preview.getByRole('tab', { name: '原文' }).focus()
  await userEvent.keyboard(' ')
  await expect(preview.getByRole('tab', { name: '原文' })).toHaveAttribute('aria-selected', 'true')
  await expect(canvas.getByRole('status', { name: '媒体状态' })).toHaveTextContent('暂停 / 进度 0')
  await userEvent.click(preview.getByRole('button', { name: '使用此字幕' }))
  await expect(canvas.getByRole('status', { name: '设置状态' })).toHaveTextContent('字幕 示例字幕 8')
  await expect(preview.getByRole('button', { name: '使用中' })).toBeDisabled()
  await userEvent.selectOptions(preview.getByRole('combobox', { name: '选择要预览的字幕' }), 'en')
  await preview.findByText('Hello', { exact: true })
  await expect(canvas.getByRole('status', { name: '设置状态' })).toHaveTextContent('字幕 示例字幕 8')
  await userEvent.keyboard('{Escape}')

  const returned = within(await page.findByRole('dialog', { name: '播放器更多设置' }))
  await waitFor(() => expect(canvas.queryByRole('complementary', { name: '字幕预览' })).not.toBeInTheDocument())
  await expect(returned.getByRole('button', { name: '查看 示例字幕 8' })).toHaveFocus()
  await expect(returned.getByRole('button', { name: '示例字幕 8' })).toHaveAttribute('aria-pressed', 'true')
  await expect(viewport.getBoundingClientRect().width).toBeCloseTo(initialWidth, 0)
})

Subtitles.test('keeps subtitle text readable below the video in a narrow viewport', async ({ canvasElement }) => {
  const { page } = await import('vitest/browser')
  const original = { width: window.innerWidth, height: window.innerHeight }
  const canvas = within(canvasElement)
  const documentPage = within(document.body)
  try {
    await page.viewport(390, 844)
    await userEvent.click(canvas.getByRole('button', { name: '更多' }))
    const settings = within(await documentPage.findByRole('dialog', { name: '播放器更多设置' }))
    await userEvent.click(settings.getByRole('button', { name: '字幕' }))
    const view = await settings.findByRole('button', { name: '查看 English' })
    view.focus()
    await userEvent.keyboard('{Enter}')
    const panel = await canvas.findByRole('complementary', { name: '字幕预览' })
    const preview = within(panel)
    await preview.findByText('Hello', { exact: true })
    const video = canvasElement.querySelector<HTMLElement>('[data-app-player-viewport]')!
    await waitFor(() => {
      expect(preview.getByRole('tabpanel').getBoundingClientRect().height).toBeGreaterThanOrEqual(80)
      expect(panel.getBoundingClientRect().top).toBeGreaterThanOrEqual(video.getBoundingClientRect().bottom)
      expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(window.innerWidth)
      expect(panel.getBoundingClientRect().right).toBeLessThanOrEqual(window.innerWidth)
    })
    await userEvent.click(preview.getByRole('button', { name: '关闭字幕预览' }))
    await waitFor(() => expect(canvas.queryByRole('complementary', { name: '字幕预览' })).not.toBeInTheDocument())
    await documentPage.findByRole('dialog', { name: '播放器更多设置' })
  }
  finally {
    await page.viewport(original.width, original.height)
  }
})

Subtitles.test('moves subtitles into more while preserving selection and return focus', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const page = within(document.body)
  await expect(canvas.queryByRole('button', { name: /^字幕/ })).not.toBeInTheDocument()
  await expect(canvas.queryByRole('button', { name: /^倍速/ })).not.toBeInTheDocument()
  await userEvent.click(canvas.getByRole('button', { name: '更多' }))
  const panel = await page.findByRole('dialog', { name: '播放器更多设置' })
  const settings = within(panel)
  await userEvent.click(settings.getByRole('button', { name: '字幕' }))
  const chinese = await settings.findByRole('button', { name: '简体中文' })
  const disable = settings.getByRole('button', { name: '关闭字幕' })
  await expect(disable).toBeDisabled()
  await expect(within(settings.getByRole('group', { name: '字幕' })).queryByRole('button', { name: '关闭字幕' })).not.toBeInTheDocument()
  await Promise.allSettled(panel.getAnimations({ subtree: true }).map(animation => animation.finished))
  const footer = disable.getBoundingClientRect()
  const last = settings.getByRole('button', { name: '示例字幕 8' })
  last.focus()
  await waitFor(() => {
    expect(last.getBoundingClientRect().bottom).toBeLessThanOrEqual(disable.getBoundingClientRect().top)
    expect(Math.abs(disable.getBoundingClientRect().y - footer.y)).toBeLessThanOrEqual(1)
  })
  chinese.focus()
  await userEvent.keyboard('{Enter}')
  await expect(chinese).toHaveAttribute('aria-pressed', 'true')
  await expect(disable).toBeEnabled()
  await expect(canvas.getByRole('status', { name: '设置状态' })).toHaveTextContent('字幕 简体中文')
  await expect(settings.getByRole('button', { name: '查看 简体中文' })).toBeEnabled()
  await expect(settings.getByRole('button', { name: '下载 简体中文' })).toBeEnabled()
  await expect(within(chinese).queryByRole('button')).not.toBeInTheDocument()
  const view = settings.getByRole('button', { name: '查看 简体中文' })
  const label = within(chinese).getByText('简体中文')
  await expect(view.getBoundingClientRect().top).toBeGreaterThanOrEqual(label.getBoundingClientRect().bottom)
  await expect(chinese.getBoundingClientRect().right).toBeGreaterThan(view.getBoundingClientRect().right)
  await expect(page.getAllByRole('dialog')).toHaveLength(1)
  await userEvent.click(settings.getByRole('button', { name: '返回' }))
  const entry = await settings.findByRole('button', { name: '字幕' })
  await waitFor(() => expect(entry).toHaveFocus())
  await expect(entry).toHaveTextContent('简体中文')
  await userEvent.click(entry)
  await userEvent.click(await settings.findByRole('button', { name: 'English' }))
  await expect(canvas.getByRole('status', { name: '设置状态' })).toHaveTextContent('字幕 English')
  await userEvent.click(settings.getByRole('button', { name: '关闭字幕' }))
  await expect(canvas.getByRole('status', { name: '设置状态' })).toHaveTextContent('字幕 关闭')
  await expect(settings.getByRole('button', { name: '关闭字幕' })).toBeDisabled()
  await userEvent.keyboard('{Escape}')
  await waitFor(() => expect(page.queryByRole('dialog')).not.toBeInTheDocument())
  await expect(canvas.getByRole('button', { name: '更多' })).toHaveFocus()
})

Subtitles.test('reveals the selected subtitle from the first frame when entering the list', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const page = within(document.body)
  const trigger = canvas.getByRole('button', { name: '更多' })
  await userEvent.click(trigger)
  let panel = await page.findByRole('dialog', { name: '播放器更多设置' })
  await userEvent.click(within(panel).getByRole('button', { name: '字幕' }))
  const last = await within(panel).findByRole('button', { name: '示例字幕 8' })
  await Promise.allSettled(panel.getAnimations({ subtree: true }).map(animation => animation.finished))
  await expect(last.getBoundingClientRect().bottom).toBeGreaterThan(within(panel).getByRole('button', { name: '关闭字幕' }).getBoundingClientRect().top)
  last.focus()
  await userEvent.keyboard('{Enter}')
  await expect(last).toHaveAttribute('aria-pressed', 'true')
  await userEvent.keyboard('{Escape}')
  await waitFor(() => expect(page.queryByRole('dialog')).not.toBeInTheDocument())

  await userEvent.click(trigger)
  panel = await page.findByRole('dialog', { name: '播放器更多设置' })
  await Promise.allSettled(panel.getAnimations({ subtree: true }).map(animation => animation.finished))
  const settings = within(panel)
  const scroll = window.scrollY

  async function enter(name: string) {
    function position() {
      const bounds = settings.getByRole('button', { name }).getBoundingClientRect()
      // 以行高归一化，区分弹窗整体缩放与列表内部的滚动。
      return {
        top: (bounds.top - settings.getByRole('heading', { name: '字幕' }).getBoundingClientRect().bottom) / bounds.height,
        bottom: (settings.getByRole('button', { name: '关闭字幕' }).getBoundingClientRect().top - bounds.bottom) / bounds.height,
      }
    }
    // 同步派发真实按钮的点击，在第一个绘制帧检查，不等待滚动到位。
    fireEvent.click(settings.getByRole('button', { name: '字幕' }))
    const first = await new Promise<{ top: number, bottom: number }>((resolve) => {
      requestAnimationFrame(() => resolve(position()))
    })
    await expect(first.top).toBeGreaterThanOrEqual(0)
    await expect(first.bottom).toBeGreaterThanOrEqual(0)
    await Promise.allSettled(panel.getAnimations({ subtree: true }).map(animation => animation.finished))
    await expect(position().top).toBeCloseTo(first.top, 3)
    await expect(window.scrollY).toBe(scroll)
  }

  await enter('示例字幕 8')
  await expect(settings.getByRole('button', { name: '示例字幕 8' })).toHaveAttribute('aria-pressed', 'true')
  await userEvent.click(settings.getByRole('button', { name: '返回' }))
  await waitFor(() => expect(settings.getByRole('button', { name: '字幕' })).toHaveFocus())
  await enter('示例字幕 8')
  await userEvent.click(settings.getByRole('button', { name: '关闭字幕' }))
  await userEvent.click(settings.getByRole('button', { name: '返回' }))
  await waitFor(() => expect(settings.getByRole('button', { name: '字幕' })).toHaveFocus())
  await enter('简体中文')
})

Subtitles.test('fades only the edges that have more content to scroll', async ({ canvasElement }) => {
  await userEvent.click(within(canvasElement).getByRole('button', { name: '更多' }))
  const panel = await within(document.body).findByRole('dialog', { name: '播放器更多设置' })
  const settings = within(panel)
  await userEvent.click(settings.getByRole('button', { name: '字幕' }))
  const group = await settings.findByRole('group', { name: '字幕' })
  await Promise.allSettled(panel.getAnimations({ subtree: true }).map(animation => animation.finished))

  function viewport(element: HTMLElement) {
    for (let parent = element.parentElement; parent; parent = parent.parentElement) {
      if (getComputedStyle(parent).overflowY === 'auto')
        return parent
    }
    throw new Error('Menu has no scroll viewport')
  }

  const scroll = viewport(group)
  async function edges(top: boolean, bottom: boolean) {
    await waitFor(() => {
      /** 读取浏览器实际绘制的遮罩透明度，不依赖组件的滚动状态或实现类名。 */
      const mask = getComputedStyle(scroll).maskImage
      const colors = mask.match(/rgba?\([^)]+\)/g) ?? []
      expect(colors.length).toBeGreaterThanOrEqual(2)
      expect(colors[0]).toBe(top ? 'rgba(0, 0, 0, 0)' : 'rgb(0, 0, 0)')
      expect(colors[colors.length - 1]).toBe(bottom ? 'rgba(0, 0, 0, 0)' : 'rgb(0, 0, 0)')
    })
  }

  await expect(scroll.scrollHeight).toBeGreaterThan(scroll.clientHeight)
  await edges(false, true)
  scroll.scrollTo({ top: (scroll.scrollHeight - scroll.clientHeight) / 2, behavior: 'instant' })
  await edges(true, true)
  scroll.scrollTo({ top: scroll.scrollHeight, behavior: 'instant' })
  await edges(true, false)
  scroll.scrollTo({ top: 0, behavior: 'instant' })
  await edges(false, true)

  await userEvent.click(settings.getByRole('button', { name: '返回' }))
  await userEvent.click(await settings.findByRole('button', { name: '倍速' }))
  await settings.findByRole('slider', { name: '播放倍速' })
  await Promise.allSettled(panel.getAnimations({ subtree: true }).map(animation => animation.finished))
  await waitFor(() => expect(scroll.scrollHeight).toBe(scroll.clientHeight))
  await edges(false, false)
})

Subtitles.test('keeps subtitle information in the header clear of expanded volume', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const page = within(document.body)
  await userEvent.click(canvas.getByRole('button', { name: '更多' }))
  const settings = within(await page.findByRole('dialog', { name: '播放器更多设置' }))
  await userEvent.click(settings.getByRole('button', { name: '字幕' }))
  await userEvent.click(await settings.findByRole('button', { name: '简体中文' }))
  await userEvent.keyboard('{Escape}')
  await waitFor(() => expect(page.queryByRole('dialog')).not.toBeInTheDocument())

  const details = canvas.getByRole('group', { name: '当前字幕' })
  await waitFor(() => expect(details).toBeVisible())
  const trigger = canvas.getByRole('button', { name: /^静音/ })
  const timeline = canvasElement.querySelector<HTMLElement>('[data-app-player-progress]')!
  const before = timeline.getBoundingClientRect()
  await userEvent.hover(trigger)
  const slider = await canvas.findByRole('slider', { name: '音量' })
  await waitFor(() => expect(slider.getBoundingClientRect().height).toBeGreaterThan(80))
  await Promise.allSettled(canvasElement.getAnimations({ subtree: true }).map(animation => animation.finished))
  const bounds = slider.getBoundingClientRect()
  const info = details.getBoundingClientRect()
  const title = canvas.getByText('示例视频.MP4', { exact: true }).getBoundingClientRect()
  const tags = canvas.getByRole('link', { name: '筛选标签：精选' }).getBoundingClientRect()
  const subtitle = canvas.getByRole('group', { name: '当前字幕' }).getBoundingClientRect()
  const size = canvas.getByText('6.16 GB', { exact: true }).getBoundingClientRect()
  const badge = canvas.getByText('1/184', { exact: true })
  const position = badge.getBoundingClientRect()
  await expect(getComputedStyle(badge).backgroundColor).not.toBe('rgba(0, 0, 0, 0)')
  await expect(position.right).toBeLessThanOrEqual(title.left)
  await expect(title.right).toBeLessThan(size.left)
  await expect(position.top).toBeLessThan(title.bottom)
  await expect(size.top).toBeLessThan(title.bottom)
  await expect(size.bottom).toBeGreaterThan(title.top)

  const path = canvas.getByRole('link', { name: '视频' }).getBoundingClientRect()
  const directory = canvas.getByRole('img', { name: '目录' }).getBoundingClientRect()
  const label = canvas.getByRole('img', { name: '标签' }).getBoundingClientRect()
  const caption = within(details).getByRole('img', { name: '字幕' }).getBoundingClientRect()
  await expect(path.top).toBeGreaterThanOrEqual(title.bottom)
  await expect(tags.top).toBeGreaterThanOrEqual(path.bottom)
  await expect(subtitle.top).toBeGreaterThanOrEqual(tags.bottom)
  await expect(directory.left).toBeCloseTo(position.left, 0)
  await expect(label.left).toBeCloseTo(directory.left, 0)
  await expect(caption.left).toBeCloseTo(directory.left, 0)
  await expect(path.left).toBeLessThan(title.left)
  await expect(tags.left).toBeCloseTo(path.left, 0)
  await expect(within(details).getByText('简体中文', { exact: true }).getBoundingClientRect().left).toBeCloseTo(path.left, 0)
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

Subtitles.test('opens subtitle selection directly from the header', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const page = within(document.body)
  await userEvent.click(canvas.getByRole('button', { name: '更多' }))
  let panel = await page.findByRole('dialog', { name: '播放器更多设置' })
  await userEvent.click(within(panel).getByRole('button', { name: '字幕' }))
  const last = await within(panel).findByRole('button', { name: '示例字幕 8' })
  last.focus()
  await userEvent.keyboard('{Enter}')
  await userEvent.keyboard('{Escape}')
  await waitFor(() => expect(page.queryByRole('dialog')).not.toBeInTheDocument())

  const entry = canvas.getByRole('button', { name: '选择字幕：示例字幕 8' })
  await userEvent.click(entry)
  panel = await page.findByRole('dialog', { name: '播放器更多设置' })
  const selected = await within(panel).findByRole('button', { name: '示例字幕 8' })
  await expect(selected).toHaveAttribute('aria-pressed', 'true')
  await Promise.allSettled(panel.getAnimations({ subtree: true }).map(animation => animation.finished))
  await expect(selected.getBoundingClientRect().top).toBeGreaterThanOrEqual(within(panel).getByRole('heading', { name: '字幕' }).getBoundingClientRect().bottom)
  await expect(selected.getBoundingClientRect().bottom).toBeLessThanOrEqual(within(panel).getByRole('button', { name: '关闭字幕' }).getBoundingClientRect().top)
  await expect(page.getAllByRole('dialog')).toHaveLength(1)
  await userEvent.keyboard('{Escape}')
  await waitFor(() => expect(page.queryByRole('dialog')).not.toBeInTheDocument())
  await expect(entry).toHaveFocus()

  await userEvent.keyboard('{Enter}')
  panel = await page.findByRole('dialog', { name: '播放器更多设置' })
  const chinese = await within(panel).findByRole('button', { name: '简体中文' })
  chinese.focus()
  await userEvent.keyboard('{Enter}')
  await expect(canvas.getByRole('button', { name: '选择字幕：简体中文' })).toBeInTheDocument()
  await userEvent.click(within(panel).getByRole('button', { name: '关闭字幕' }))
  await waitFor(() => expect(canvas.queryByRole('button', { name: /^选择字幕：/ })).not.toBeInTheDocument())
  await expect(within(panel).getByRole('button', { name: '关闭字幕' })).toBeDisabled()
})
