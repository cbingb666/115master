import type { PlayerContext } from '../../hooks/usePlayerProvide'
import type { SubtitleAppearance, Subtitle as SubtitleTrack } from '../../types'
import { Button } from '@115master/ui'
import { expect, fireEvent, userEvent, waitFor, within } from 'storybook/test'
import { computed, provide, reactive, ref, shallowRef } from 'vue'
import preview from '../../../../../.storybook/preview'
import { EventMitt, EVENTS } from '../../events'
import { PlayerSymbol } from '../../hooks/usePlayerProvide'
import { DEFAULT_SUBTITLE_APPEARANCE, SUBTITLE_OUTLINE_STYLES } from '../../subtitleAppearance'
import SubtitleAdjustments from '../Controls/SubtitleAdjustments'
import { ssa, styledSsa } from './fixtures/ssa'
import Subtitle from './index'

const ass = `[Script Info]
ScriptType: v4.00+
PlayResX: 640
PlayResY: 360
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Default,Arial,28,&H00FFFFFF,&H000000FF,&H00000000,&H80000000,0,0,0,0,100,100,0,0,1,2,1,2,20,20,20,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,0:00:01.00,0:00:05.00,Default,,0,0,0,,{\\an8\\pos(320,30)\\c&H00FFFF&}上方标题
Dialogue: 0,0:00:01.00,0:00:05.00,Default,,0,0,0,,第一行\\N第二行
Dialogue: 1,0:00:01.00,0:00:05.00,Default,,0,0,0,,{\\an7\\pos(30,150)\\b1}同步注释
Dialogue: 0,0:00:06.00,0:00:09.00,Default,,0,0,0,,后续字幕
`

function track(format: string, text: string): SubtitleTrack {
  return {
    id: format,
    format,
    label: `${format.toUpperCase()} 字幕`,
    srclang: 'zh-CN',
    kind: 'subtitles',
    raw: new Blob([text], { type: 'text/plain;charset=utf-8' }),
  }
}

const recoverableAss = ass
  .replace('Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n', '')
  .replace('Dialogue: 0,0:00:06.00,0:00:09.00,Default,,0,0,0,,后续字幕', 'Format: End, Text, Start, Style,\nDialogue: 0:0:9,后续,字幕,0:0:6,Default')
  .replace(/\n/g, '\r')

const meta = preview.type<{ args: { initialFormat: 'ass' | 'srt' | 'ssa', settings: boolean, assSource?: string } }>().meta({
  title: 'UI/XPlayer/Subtitle',
  component: Subtitle,
  args: { initialFormat: 'ass', settings: false },
  tags: ['autodocs', 'test'],
  parameters: {
    controls: { disable: true },
    docs: {
      description: {
        component: '显示当前选择的字幕。默认使用播放器统一样式，也可在字幕设置中切换为 ASS、SSA 的原始样式；两种模式共用播放时钟和时间偏移。',
      },
    },
  },
  render: args => ({
    components: { Button, Subtitle, SubtitleAdjustments },
    setup() {
      const root = shallowRef<HTMLDivElement | null>(null)
      const canvas = shallowRef<HTMLCanvasElement | null>(null)
      const assTrack = track('ass', args.assSource ?? ass)
      const ssaTrack = track('ssa', ssa)
      const styledSsaTrack = { ...track('ssa', styledSsa), id: 'styled-ssa' }
      const srtTrack = track('srt', '1\n00:00:01,000 --> 00:00:05,000\nSRT 字幕内容\n')
      const multilineTrack = { ...track('srt', '1\n00:00:01,000 --> 00:00:05,000\n穿过风雨，依然向前。\nThrough the storm, we carry on, following the light until we reach home.\n'), id: 'multiline' }
      const vttTrack = track('vtt', 'WEBVTT\n\n00:00:01.000 --> 00:00:05.000\nVTT 字幕内容\n')
      const fontTrack = {
        ...track('ass', ass
          .replace('Style: Default,Arial,', 'Style: Default,Arial";background-image:var(--ass-story-background);font-family:"Arial,')
          .replace('上方标题', '字体示例')),
        id: 'ass-font',
      }
      const motionTrack = {
        ...track('ass', ass.replace('Dialogue: 0,0:00:06.00', 'Dialogue: 0,0:00:01.00,0:00:05.00,Default,,0,0,0,,{\\an7\\move(40,100,520,100)}移动字幕\nDialogue: 0,0:00:06.00')),
        id: 'ass-motion',
      }
      const current = shallowRef<SubtitleTrack | null>(args.initialFormat === 'srt' ? srtTrack : args.initialFormat === 'ssa' ? ssaTrack : assTrack)
      const delay = ref(0)
      const appearance = reactive<SubtitleAppearance>({ ...DEFAULT_SUBTITLE_APPEARANCE, unifiedStyle: args.settings || args.initialFormat === 'srt' })
      const backgroundOpacity = computed({
        get: () => 100 - (appearance.backgroundTransparency ?? DEFAULT_SUBTITLE_APPEARANCE.backgroundTransparency),
        set: value => appearance.backgroundTransparency = 100 - value,
      })
      const safeAreaBottom = ref('0px')
      const isDragging = ref(false)
      const isSeeking = ref(false)
      const narrow = ref(false)
      const core = reactive({
        currentTime: 2,
        paused: true,
        isLoading: false,
        playbackRate: 1,
        videoWidth: 640,
        videoHeight: 360,
        getRenderElement: () => canvas.value,
      })
      const eventMitt = new EventMitt()
      const ctx = {
        refs: { rootRef: root, playerElementRef: root },
        subtitles: { current, delay, adjustDelay: (delta: number) => delay.value += delta, resetDelay: () => delay.value = 0 },
        rootProps: { subtitleAppearance: appearance },
        rootEmit: (event: string, value: SubtitleAppearance) => {
          if (event === 'update:subtitleAppearance')
            Object.assign(appearance, value)
        },
        playerCore: shallowRef(core),
        cssVar: { safeAreaBottom },
        progressBar: { isDragging, isSeeking },
        eventMitt,
        logger: console,
      } as unknown as PlayerContext
      provide(PlayerSymbol, ctx)
      function seek(time: number) {
        core.currentTime = time
        eventMitt.emit(EVENTS.SEEKING, ctx)
        eventMitt.emit(EVENTS.SEEKED, ctx)
      }
      return { SUBTITLE_OUTLINE_STYLES, args, root, canvas, current, delay, appearance, backgroundOpacity, safeAreaBottom, assTrack, ssaTrack, styledSsaTrack, srtTrack, vttTrack, multilineTrack, fontTrack, motionTrack, narrow, core, seek, isDragging, isSeeking }
    },
    template: `
      <div class="space-y-4">
        <div
          ref="root"
          role="group"
          aria-label="视频画面"
          class="relative aspect-video w-full overflow-hidden rounded-xl bg-black [--ass-story-background:linear-gradient(red,red)]"
          :class="narrow ? 'max-w-[320px]' : 'max-w-[640px]'"
        >
          <canvas ref="canvas" width="640" height="360" class="absolute inset-0 size-full" aria-hidden="true" />
          <Subtitle />
        </div>
        <div class="flex flex-wrap gap-2">
          <Button @click="current = assTrack">ASS 字幕</Button>
          <Button v-if="args.initialFormat === 'ssa' || args.settings" @click="current = ssaTrack">SSA 字幕</Button>
          <Button v-if="args.initialFormat === 'ssa' || args.settings" @click="current = styledSsaTrack">SSA 自定义样式</Button>
          <Button @click="current = srtTrack">SRT 字幕</Button>
          <Button @click="current = vttTrack">VTT 字幕</Button>
          <Button @click="current = multilineTrack">双语多行字幕</Button>
          <Button @click="current = fontTrack">特殊字体字幕</Button>
          <Button @click="current = motionTrack">动画字幕</Button>
          <Button @click="current = null">关闭字幕</Button>
          <Button @click="seek(7)">跳至 7 秒</Button>
          <Button @click="seek(2)">跳至 2 秒</Button>
          <Button @click="narrow = !narrow">切换画面尺寸</Button>
          <Button @click="core.paused = !core.paused">{{ core.paused ? '播放' : '暂停' }}</Button>
          <Button @click="core.playbackRate = 2">两倍速</Button>
          <Button @click="isDragging = true">开始拖拽预览</Button>
          <Button @click="isSeeking = true; isDragging = false">松手等待跳转</Button>
          <Button @click="isSeeking = false">完成跳转</Button>
        </div>
        <div class="flex flex-wrap gap-2" role="group" aria-label="字幕时间">
          <Button @click="delay -= 0.5">提前 0.5 秒</Button>
          <Button @click="delay += 0.5">延后 0.5 秒</Button>
          <Button @click="delay = 0">恢复同步</Button>
        </div>
        <div v-if="args.initialFormat === 'srt'" class="flex flex-wrap gap-2" role="group" aria-label="字幕显示">
          <label>统一样式<input v-model="appearance.unifiedStyle" type="checkbox" role="switch" class="toggle toggle-sm"></label>
          <Button @click="appearance.size = 140">大号字幕</Button>
          <Button @click="appearance.position = 68">提高字幕</Button>
          <Button @click="appearance.style = 'outline'">文字描边</Button>
          <label>描边风格<select v-model="appearance.outlineStyle" aria-label="描边风格"><option v-for="option in SUBTITLE_OUTLINE_STYLES" :key="option.value" :value="option.value">{{ option.label }}</option></select></label>
          <Button @click="appearance.style = 'background'">底色</Button>
          <label>字幕颜色<input v-model="appearance.textColor" type="color" aria-label="字幕颜色"></label>
          <label>背景颜色<input v-model="appearance.backgroundColor" type="color" aria-label="背景颜色"></label>
          <label>底色不透明度<input v-model.number="backgroundOpacity" type="range" min="0" max="100" step="5" aria-label="字幕底色不透明度" class="range range-xs"></label>
          <Button @click="safeAreaBottom = '64px'">显示控制栏</Button>
        </div>
        <div v-if="args.settings" class="ui-surface-panel w-full max-w-96 rounded-xl p-4"><SubtitleAdjustments /></div>
        <output aria-label="播放时间">{{ core.currentTime }} 秒</output>
      </div>
    `,
  }),
})

export const UnifiedStyle = meta.story({ name: '原始与统一样式', args: { settings: true } })

export const Default = meta.story({ name: 'ASS 字幕' })
export const LegacySsa = meta.story({ name: 'SSA 字幕', args: { initialFormat: 'ssa' } })
export const Appearance = meta.story({ name: '字幕显示调整', args: { initialFormat: 'srt' } })
export const Recovered = meta.story({ name: '格式不规整的 ASS', args: { assSource: recoverableAss } })

async function checkScrubVisibility(canvasElement: HTMLElement, dialogue: string) {
  const canvas = within(canvasElement)
  const picture = within(canvas.getByRole('group', { name: '视频画面' }))
  const text = await picture.findByText(dialogue)
  await expect(text).toBeVisible()
  await userEvent.click(canvas.getByRole('button', { name: '开始拖拽预览' }))
  await expect(text).not.toBeVisible()
  await userEvent.click(canvas.getByRole('button', { name: '松手等待跳转' }))
  await expect(text).not.toBeVisible()
  await userEvent.click(canvas.getByRole('button', { name: '完成跳转' }))
  await waitFor(() => expect(picture.getByText(dialogue)).toBeVisible())
}

Default.test('拖拽与松手交接期间隐藏原样式字幕，交接完成后恢复', async ({ canvasElement }) => {
  await checkScrubVisibility(canvasElement, '上方标题')
})

Appearance.test('拖拽与松手交接期间隐藏文本字幕，交接完成后恢复', async ({ canvasElement }) => {
  await checkScrubVisibility(canvasElement, 'SRT 字幕内容')
})

Recovered.test('preserves authored styling and complete dialogue after recovering event fields', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const picture = within(canvas.getByRole('group', { name: '视频画面' }))
  const title = await picture.findByText('上方标题')
  await expect(getComputedStyle(title).color).toBe('rgb(255, 255, 0)')
  await userEvent.click(canvas.getByRole('button', { name: '跳至 7 秒' }))
  await expect(await picture.findByText('后续,字幕')).toBeVisible()
  await expect(picture.queryByRole('button', { name: '查看字幕时间轴' })).not.toBeInTheDocument()
})

Default.test('refreshes paused ASS dialogue immediately when subtitle time changes', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const picture = within(canvas.getByRole('group', { name: '视频画面' }))
  await expect(await picture.findByText('上方标题')).toBeVisible()
  for (let index = 0; index < 3; index++)
    await userEvent.click(canvas.getByRole('button', { name: '延后 0.5 秒' }))
  await waitFor(() => expect(picture.queryByText('上方标题')).not.toBeInTheDocument())
  await expect(canvas.getByRole('status', { name: '播放时间' })).toHaveTextContent('2 秒')
  await userEvent.click(canvas.getByRole('button', { name: '恢复同步' }))
  await expect(await picture.findByText('上方标题')).toBeVisible()
})

Appearance.test('updates text size, position and contrast while keeping clear of player controls', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const picture = within(canvas.getByRole('group', { name: '视频画面' }))
  const text = await picture.findByText('SRT 字幕内容')
  const initialSize = Number.parseFloat(getComputedStyle(text).fontSize)
  await userEvent.click(canvas.getByRole('button', { name: '大号字幕' }))
  await waitFor(() => expect(Number.parseFloat(getComputedStyle(text).fontSize)).toBeCloseTo(initialSize * 1.4, 1))
  const originalBottom = text.getBoundingClientRect().bottom
  await userEvent.click(canvas.getByRole('button', { name: '提高字幕' }))
  await waitFor(() => expect(text.getBoundingClientRect().bottom).toBeCloseTo(originalBottom - (68 - DEFAULT_SUBTITLE_APPEARANCE.position), 0))
  await userEvent.click(canvas.getByRole('button', { name: '显示控制栏' }))
  await waitFor(() => expect(text.getBoundingClientRect().bottom).toBeCloseTo(originalBottom - (68 - DEFAULT_SUBTITLE_APPEARANCE.position) - 64, 0))
  await userEvent.click(canvas.getByRole('button', { name: '文字描边' }))
  await expect(getComputedStyle(text).backgroundColor).toBe('rgba(0, 0, 0, 0)')
  await expect(Number.parseFloat(getComputedStyle(text).webkitTextStrokeWidth)).toBeGreaterThan(0)
  await userEvent.click(canvas.getByRole('button', { name: '底色' }))
  await expect(getComputedStyle(text).backgroundColor).not.toBe('rgba(0, 0, 0, 0)')
  await expect(getComputedStyle(text).textShadow).toBe('none')
})

Appearance.test('keeps subtitle geometry stable when toggling the background', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const picture = within(canvas.getByRole('group', { name: '视频画面' }))
  for (const [name, text] of [['SRT 字幕', 'SRT 字幕内容'], ['双语多行字幕', /穿过风雨，依然向前/]] as const) {
    await userEvent.click(canvas.getByRole('button', { name }))
    await picture.findByText(text)
    await userEvent.click(canvas.getByRole('button', { name: '文字描边' }))
    const subtitle = await picture.findByRole('button', { name: '查看字幕时间轴' })
    const before = subtitle.getBoundingClientRect()
    await userEvent.click(canvas.getByRole('button', { name: '底色' }))
    const after = subtitle.getBoundingClientRect()
    await expect(after.height).toBeCloseTo(before.height, 1)
    await expect(after.top).toBeCloseTo(before.top, 1)
    await expect(after.width).toBeCloseTo(before.width, 1)
  }
})

Appearance.test('changes only the background opacity for SRT and VTT subtitles', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  await userEvent.click(canvas.getByRole('button', { name: '底色' }))
  const picture = within(canvas.getByRole('group', { name: '视频画面' }))
  const slider = canvas.getByRole('slider', { name: '字幕底色不透明度' })
  for (const format of ['SRT', 'VTT']) {
    await userEvent.click(canvas.getByRole('button', { name: `${format} 字幕` }))
    const text = await picture.findByText(`${format} 字幕内容`)
    for (const opacity of [0, 50, 100]) {
      fireEvent.input(slider, { target: { value: String(opacity) } })
      await waitFor(() => expect(getComputedStyle(text).backgroundColor).toBe(opacity === 100 ? 'rgb(0, 0, 0)' : `rgba(0, 0, 0, ${opacity / 100})`))
      await expect(getComputedStyle(text).opacity).toBe('1')
      await expect(getComputedStyle(text).color).toBe('rgb(255, 255, 255)')
    }
  }
})

Appearance.test('renders selected subtitle colors for SRT and VTT with background opacity', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  await userEvent.click(canvas.getByRole('button', { name: '底色' }))
  const picture = within(canvas.getByRole('group', { name: '视频画面' }))
  fireEvent.input(canvas.getByLabelText('字幕颜色'), { target: { value: '#ffff00' } })
  fireEvent.input(canvas.getByLabelText('背景颜色'), { target: { value: '#123456' } })
  for (const format of ['SRT', 'VTT']) {
    await userEvent.click(canvas.getByRole('button', { name: `${format} 字幕` }))
    const text = await picture.findByText(`${format} 字幕内容`)
    await waitFor(() => expect(getComputedStyle(text).color).toBe('rgb(255, 255, 0)'))
    await expect(getComputedStyle(text).backgroundColor).toBe('rgba(18, 52, 86, 0.5)')
  }
})

Appearance.test('preserves authored ASS appearance after changing plain subtitle display settings', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const picture = within(canvas.getByRole('group', { name: '视频画面' }))
  await userEvent.click(canvas.getByRole('switch', { name: '统一样式' }))
  await userEvent.click(canvas.getByRole('button', { name: 'ASS 字幕' }))
  const original = await picture.findByText('上方标题')
  const originalSize = getComputedStyle(original).fontSize
  const originalPosition = original.getBoundingClientRect()
  await userEvent.click(canvas.getByRole('button', { name: 'SRT 字幕' }))
  await userEvent.click(canvas.getByRole('switch', { name: '统一样式' }))
  await userEvent.click(canvas.getByRole('button', { name: '大号字幕' }))
  await userEvent.click(canvas.getByRole('button', { name: '提高字幕' }))
  await userEvent.click(canvas.getByRole('button', { name: '文字描边' }))
  fireEvent.input(canvas.getByLabelText('字幕颜色'), { target: { value: '#00ff00' } })
  fireEvent.input(canvas.getByLabelText('背景颜色'), { target: { value: '#123456' } })
  await userEvent.click(canvas.getByRole('switch', { name: '统一样式' }))
  await userEvent.click(canvas.getByRole('button', { name: 'ASS 字幕' }))
  const restored = await picture.findByText('上方标题')
  await expect(getComputedStyle(restored).fontSize).toBe(originalSize)
  await expect(getComputedStyle(restored).color).toBe('rgb(255, 255, 0)')
  await expect(restored.getBoundingClientRect().left).toBeCloseTo(originalPosition.left, 0)
  await expect(restored.getBoundingClientRect().top).toBeCloseTo(originalPosition.top, 0)
})

Default.test('preserves ASS colors, positioning, line breaks and simultaneous dialogue', async ({ canvasElement }) => {
  const picture = within(within(canvasElement).getByRole('group', { name: '视频画面' }))
  const title = await picture.findByText('上方标题')
  const first = await picture.findByText('第一行')
  const second = await picture.findByText('第二行')
  const note = await picture.findByText('同步注释')
  await expect(title).toBeVisible()
  await expect(first).toBeVisible()
  await expect(second).toBeVisible()
  await expect(note).toBeVisible()
  await expect(getComputedStyle(title).color).toBe('rgb(255, 255, 0)')
  await waitFor(() => {
    expect(title.getBoundingClientRect().bottom).toBeLessThan(first.getBoundingClientRect().top)
    expect(second.getBoundingClientRect().top).toBeGreaterThan(first.getBoundingClientRect().top)
    expect(note.getBoundingClientRect().left).toBeLessThan(first.getBoundingClientRect().left)
  })
})

Default.test('seeks both directions and clears the previous track when switching or disabling subtitles', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const picture = within(canvas.getByRole('group', { name: '视频画面' }))
  await expect(await picture.findByText('上方标题')).toBeVisible()
  await userEvent.click(canvas.getByRole('button', { name: '跳至 7 秒' }))
  await expect(await picture.findByText('后续字幕')).toBeVisible()
  await expect(picture.queryByText('上方标题')).not.toBeInTheDocument()
  await userEvent.click(canvas.getByRole('button', { name: '跳至 2 秒' }))
  await expect(await picture.findByText('上方标题')).toBeVisible()
  await expect(picture.queryByText('后续字幕')).not.toBeInTheDocument()
  await userEvent.click(canvas.getByRole('button', { name: 'SRT 字幕' }))
  await expect(await picture.findByText('SRT 字幕内容')).toBeVisible()
  await expect(picture.queryByText('上方标题')).not.toBeInTheDocument()
  await userEvent.click(canvas.getByRole('button', { name: 'VTT 字幕' }))
  await expect(await picture.findByText('VTT 字幕内容')).toBeVisible()
  await expect(picture.queryByText('SRT 字幕内容')).not.toBeInTheDocument()
  await userEvent.click(canvas.getByRole('button', { name: 'ASS 字幕' }))
  await expect(await picture.findByText('上方标题')).toBeVisible()
  await userEvent.click(canvas.getByRole('button', { name: '关闭字幕' }))
  await waitFor(() => expect(picture.queryByText('上方标题')).not.toBeInTheDocument())
})

Default.test('scales ASS placement and text with the video picture', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const picture = canvas.getByRole('group', { name: '视频画面' })
  const title = await within(picture).findByText('上方标题')
  const initialFontSize = Number.parseFloat(getComputedStyle(title).fontSize)
  const initialWidth = picture.getBoundingClientRect().width
  await userEvent.click(canvas.getByRole('button', { name: '切换画面尺寸' }))
  await waitFor(() => {
    const resized = within(picture).getByText('上方标题')
    expect(picture.getBoundingClientRect().width).toBeCloseTo(initialWidth / 2, 0)
    expect(Number.parseFloat(getComputedStyle(resized).fontSize)).toBeCloseTo(initialFontSize / 2, 0)
    expect(resized.getBoundingClientRect().left).toBeGreaterThanOrEqual(picture.getBoundingClientRect().left)
    expect(resized.getBoundingClientRect().right).toBeLessThanOrEqual(picture.getBoundingClientRect().right)
  })
})

Default.test('treats subtitle font names as text without applying extra CSS declarations', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  await userEvent.click(canvas.getByRole('button', { name: '特殊字体字幕' }))
  const text = await within(canvas.getByRole('group', { name: '视频画面' })).findByText('字体示例')
  await expect(text).toBeVisible()
  await expect(getComputedStyle(text).backgroundImage).toBe('none')
})

Default.test('plays ASS motion at the selected speed and freezes it while paused', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const picture = canvas.getByRole('group', { name: '视频画面' })
  await userEvent.click(canvas.getByRole('button', { name: '动画字幕' }))
  await expect(await within(picture).findByText('移动字幕')).toBeVisible()
  const animations = () => picture.getAnimations({ subtree: true })
  await waitFor(() => {
    expect(animations()).toHaveLength(1)
    expect(animations()[0].playState).toBe('paused')
  })
  await userEvent.click(canvas.getByRole('button', { name: '两倍速' }))
  await waitFor(() => expect(animations()[0].playbackRate).toBe(2))
  await userEvent.click(canvas.getByRole('button', { name: '播放' }))
  await waitFor(() => expect(animations()[0].playState).toBe('running'))
  const position = () => within(picture).getByText('移动字幕').getBoundingClientRect().left
  const before = position()
  await waitFor(() => expect(position()).toBeGreaterThan(before + 1))
  await userEvent.click(canvas.getByRole('button', { name: '暂停' }))
  await waitFor(() => {
    expect(animations()[0].playState).toBe('paused')
    expect(animations()[0].playbackRate).toBe(2)
  })
  await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
  const paused = position()
  await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
  await expect(position()).toBeCloseTo(paused, 1)
})

Appearance.test('renders subtitle presets for SRT and VTT and clears effects in background mode', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const picture = within(canvas.getByRole('group', { name: '视频画面' }))
  for (const format of ['SRT', 'VTT']) {
    await userEvent.click(canvas.getByRole('button', { name: `${format} 字幕` }))
    await userEvent.click(canvas.getByRole('button', { name: '文字描边' }))
    const text = await picture.findByText(`${format} 字幕内容`)
    const effects = new Set<string>()
    for (const option of SUBTITLE_OUTLINE_STYLES) {
      await userEvent.selectOptions(canvas.getByRole('combobox', { name: '描边风格' }), option.value)
      const style = getComputedStyle(text)
      effects.add(`${style.webkitTextStroke} / ${style.textShadow}`)
    }
    await expect(effects.size).toBe(4)
    await userEvent.click(canvas.getByRole('button', { name: '底色' }))
    await expect(getComputedStyle(text).textShadow).toBe('none')
    await expect(Number.parseFloat(getComputedStyle(text).webkitTextStrokeWidth)).toBe(0)
  }
})

Appearance.test('renders comic outlines without shadows while preserving bilingual wrapping', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const picture = within(canvas.getByRole('group', { name: '视频画面' }))
  await userEvent.selectOptions(canvas.getByRole('combobox', { name: '描边风格' }), 'comic')
  await userEvent.click(canvas.getByRole('button', { name: '双语多行字幕' }))
  const text = await picture.findByText('穿过风雨，依然向前。 Through the storm, we carry on, following the light until we reach home.')
  function expectAlignedOutline() {
    const outline = text.querySelector('[aria-hidden="true"]')
    if (!outline)
      throw new Error('漫画字幕缺少外描边')
    const foreground = text.getBoundingClientRect()
    const background = outline.getBoundingClientRect()
    for (const edge of ['left', 'top', 'width', 'height'] as const)
      expect(background[edge]).toBeCloseTo(foreground[edge], 1)
  }
  expectAlignedOutline()
  await expect(getComputedStyle(text).textShadow).toBe('none')
  await expect(Number.parseFloat(getComputedStyle(text).webkitTextStrokeWidth)).toBeGreaterThan(0)
  const initialStroke = Number.parseFloat(getComputedStyle(text).webkitTextStrokeWidth)
  await userEvent.click(canvas.getByRole('button', { name: '大号字幕' }))
  await waitFor(() => expect(Number.parseFloat(getComputedStyle(text).webkitTextStrokeWidth)).toBeCloseTo(initialStroke * 1.4, 1))
  expectAlignedOutline()
  await expect(text.getBoundingClientRect().height).toBeGreaterThan(Number.parseFloat(getComputedStyle(text).lineHeight) * 2)
  await userEvent.click(canvas.getByRole('button', { name: '切换画面尺寸' }))
  await expect(text).toBeVisible()
  await waitFor(expectAlignedOutline)
  await expect(text.getBoundingClientRect().width).toBeLessThanOrEqual(canvas.getByRole('group', { name: '视频画面' }).getBoundingClientRect().width)
  await userEvent.click(canvas.getByRole('button', { name: '底色' }))
  await expect(Number.parseFloat(getComputedStyle(text).webkitTextStrokeWidth)).toBe(0)
  await expect(getComputedStyle(text).textShadow).toBe('none')
})

LegacySsa.test('renders legacy SSA with missing styles, preserves timing and converts authored styles', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const frame = canvas.getByRole('group', { name: '视频画面' })
  const picture = within(frame)
  const first = await picture.findByText('SSA 字幕,包含逗号')
  await expect(first).toBeVisible()
  const second = await picture.findByText('第二行')
  await expect(second.getBoundingClientRect().top).toBeGreaterThan(first.getBoundingClientRect().top)
  await userEvent.click(canvas.getByRole('button', { name: '跳至 7 秒' }))
  await expect(await picture.findByText('SSA 后续字幕')).toBeVisible()
  await expect(picture.queryByText('SSA 字幕,包含逗号')).not.toBeInTheDocument()
  await userEvent.click(canvas.getByRole('button', { name: '跳至 2 秒' }))
  await userEvent.click(canvas.getByRole('button', { name: 'SSA 自定义样式' }))
  await waitFor(() => {
    const text = picture.getByText('SSA 字幕,包含逗号')
    expect(getComputedStyle(text).color).toBe('rgb(255, 255, 0)')
    expect(text.getBoundingClientRect().top).toBeLessThan(frame.getBoundingClientRect().top + frame.clientHeight / 2)
  })
  for (let index = 0; index < 3; index++)
    await userEvent.click(canvas.getByRole('button', { name: '延后 0.5 秒' }))
  await waitFor(() => expect(picture.queryByText('SSA 字幕,包含逗号')).not.toBeInTheDocument())
  await userEvent.click(canvas.getByRole('button', { name: '恢复同步' }))
  await expect(await picture.findByText('SSA 字幕,包含逗号')).toBeVisible()
  await userEvent.click(canvas.getByRole('button', { name: '关闭字幕' }))
  await waitFor(() => expect(picture.queryByText('SSA 字幕,包含逗号')).not.toBeInTheDocument())
})

UnifiedStyle.test('applies the unified style switch to all subtitle formats and restores their default display', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const picture = within(canvas.getByRole('group', { name: '视频画面' }))
  const settings = within(canvas.getByRole('group', { name: '时间与显示' }))
  const toggle = settings.getByRole('switch', { name: '统一样式' })
  await expect(toggle).toBeChecked()
  await userEvent.click(toggle)
  await expect(toggle).not.toBeChecked()
  await expect(getComputedStyle(await picture.findByText('上方标题')).color).toBe('rgb(255, 255, 0)')
  await expect(settings.getByRole('slider', { name: '字幕字体大小' })).toBeVisible()
  toggle.focus()
  await userEvent.keyboard(' ')
  await expect(toggle).toBeChecked()
  const unified = await picture.findByText('上方标题 第一行 第二行 同步注释')
  await expect(getComputedStyle(unified).color).toBe('rgb(255, 255, 255)')
  const size = Number.parseFloat(getComputedStyle(unified).fontSize)
  fireEvent.input(settings.getByRole('slider', { name: '字幕字体大小' }), { target: { value: '140' } })
  await waitFor(() => expect(Number.parseFloat(getComputedStyle(unified).fontSize)).toBeCloseTo(size * 1.4, 1))
  await userEvent.click(settings.getByRole('radio', { name: '黄色' }))
  await expect(getComputedStyle(unified).color).toBe('rgb(255, 218, 68)')
  await userEvent.click(canvas.getByRole('button', { name: 'SSA 自定义样式' }))
  const legacy = await picture.findByText('SSA 字幕,包含逗号 第二行')
  await expect(getComputedStyle(legacy).color).toBe('rgb(255, 218, 68)')
  await userEvent.click(toggle)
  await expect(toggle).not.toBeChecked()
  await expect(getComputedStyle(await picture.findByText('SSA 字幕,包含逗号')).color).toBe('rgb(255, 255, 0)')
  await userEvent.click(canvas.getByRole('button', { name: 'ASS 字幕' }))
  await expect(getComputedStyle(await picture.findByText('上方标题')).color).toBe('rgb(255, 255, 0)')
  await userEvent.click(toggle)
  for (const format of ['SRT', 'VTT']) {
    await userEvent.click(canvas.getByRole('button', { name: `${format} 字幕` }))
    const plain = await picture.findByText(`${format} 字幕内容`)
    await expect(getComputedStyle(plain).color).toBe('rgb(255, 218, 68)')
    await userEvent.click(toggle)
    await expect(getComputedStyle(plain).color).toBe('rgb(255, 255, 255)')
    await expect(settings.getByRole('slider', { name: '字幕字体大小' })).toBeVisible()
    await userEvent.click(toggle)
    await expect(getComputedStyle(plain).color).toBe('rgb(255, 218, 68)')
    await expect(settings.getByRole('slider', { name: '字幕字体大小' })).toHaveValue('140')
  }
  await userEvent.click(settings.getByRole('button', { name: '恢复显示默认设置' }))
  await expect(toggle).toBeChecked()
  await expect(toggle).toHaveFocus()
  await expect(canvas.getByRole('status', { name: '播放时间' })).toHaveTextContent('2 秒')
})
