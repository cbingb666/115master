import { expect, userEvent, waitFor, within } from 'storybook/test'
import { ref, watch } from 'vue'
import preview from '../../../.storybook/preview'
import { assTimeline, ssaTimeline } from './fixtures/ass'
import SubtitlePreview from './SubtitlePreview.vue'

const items = [
  { id: 'zh', label: '海边来信.zh-CN.srt', format: 'srt', source: '115' },
  { id: 'dual', label: '海边来信.双语.srt', format: 'srt', source: 'Thunder' },
  { id: 'ass', label: '海边来信.ass', format: 'ass', source: 'Thunder' },
  { id: 'ssa', label: '海边来信.ssa', format: 'ssa', source: '本地' },
  { id: 'other', label: '海边来信.ass', format: 'ass' },
]
const text: Record<string, string> = {
  ass: assTimeline,
  ssa: ssaTimeline,
  zh: '1\n00:01:08,500 --> 00:01:11,200\n你还记得第一次来这里的时候吗？\n\n2\n00:01:12,040 --> 00:01:14,600\n那天的风也像今天一样。',
  dual: '1\n00:01:08,500 --> 00:01:11,200\n你还记得第一次来这里的时候吗？\nDo you remember the first time we came here?\n\n2\n00:01:12,040 --> 00:01:14,600\n那天的风也像今天一样。\nThe wind was just like this.',
  other: '[Script Info]\nTitle: 海边来信\n\n[Events]\nDialogue: 0,0:01:08.50,0:01:11.20,Default,,0,0,0,,你还记得第一次来这里的时候吗？',
}

const longTranscript = Array.from({ length: 30 }, (_, index) => {
  const minute = String(index).padStart(2, '0')
  return `${index + 1}\n00:${minute}:00,000 --> 00:${minute}:01,000\n第 ${index + 1} 句台词`
}).join('\n\n')

const meta = preview.type<{ args: { fixture: 'ready' | 'failed' | 'empty' | 'long' } }>().meta({
  title: 'App/SubtitlePreview',
  component: SubtitlePreview,
  args: { items, previewId: 'dual', canApply: false, canSeek: false, canReturn: false, seekDisabled: false, applyPending: false, fixture: 'ready', load: async (id: string) => new Blob([text[id]]) },
  argTypes: {
    previewId: { control: 'select', options: items.map(item => item.id) },
    canApply: { control: 'boolean' },
    canSeek: { control: 'boolean' },
    canReturn: { control: 'boolean' },
    seekDisabled: { control: 'boolean' },
    currentTime: { control: 'number' },
    load: { control: false },
    fixture: { control: false },
  },
  render: args => ({
    components: { SubtitlePreview },
    setup() {
      const previewId = ref(args.previewId)
      const currentId = ref('zh')
      const open = ref(true)
      const outcome = ref('')
      const time = ref<number>()
      let attempts = 0
      watch(() => args.previewId, id => previewId.value = id)
      const load = async (id: string) => {
        if (args.fixture === 'failed' && attempts++ === 0)
          throw new Error('网络不可用')
        return new Blob([args.fixture === 'empty' ? '' : args.fixture === 'long' && id === 'zh' ? longTranscript : text[id]])
      }
      const seek = (seconds: number) => {
        time.value = seconds
        if (args.canApply)
          currentId.value = previewId.value
      }
      return { args, previewId, currentId, open, outcome, load, time, seek }
    },
    template: `
      <div class="h-[40rem] w-full max-w-[26.25rem] overflow-hidden rounded-xl border border-base-content/10">
        <SubtitlePreview v-if="open" :items="args.items" :preview-id="previewId" :can-apply="args.canApply" :can-seek="args.canSeek" :can-return="args.canReturn" :seek-disabled="args.seekDisabled" :apply-pending="args.applyPending" :apply-error="args.applyError" :current-id="currentId" :current-time="time ?? args.currentTime" :load="load" @apply="currentId = $event" @seek="seek" @back="open = false; outcome = '已返回字幕列表'" @close="open = false; outcome = '已关闭字幕预览'" />
        <p v-else role="status" class="p-5">{{ outcome }}</p>
      </div>
      <output v-if="args.canApply" class="mt-3 block text-sm" aria-label="当前字幕">{{ currentId }}</output>
      <output v-if="args.canSeek" class="mt-2 block text-sm" aria-label="跳转位置">{{ time ?? '未跳转' }}</output>
      <button v-if="args.fixture === 'long'" class="btn btn-sm mt-2" @click="time = (time ?? args.currentTime ?? 0) + 60">前进 1 分钟</button>
    `,
  }),
  parameters: {
    docs: { description: { component: '查看字幕时间轴、原文及下载字幕。播放器中点击时间轴条目可使用这份字幕并跳到对应时间。' } },
  },
  tags: ['autodocs', 'test'],
})

export const Default = meta.story({ name: '字幕阅读' })

export const LongName = meta.story({
  name: '长字幕名称',
  args: { items: [{ id: 'dual', label: 'www.98T.la@start-177.非常长的字幕名称.中文字幕版本.srt', format: 'srt', source: 'Thunder' }] },
})

Default.test('shows the previewed subtitle details', async ({ canvasElement }) => {
  const panel = within(canvasElement).getByRole('complementary', { name: '字幕预览' })
  await expect(within(panel).getByRole('heading', { name: '字幕预览' })).toBeVisible()
  await expect(within(panel).getByRole('heading', { name: '海边来信.双语.srt' })).toBeVisible()
  await expect(within(panel).getByText('SRT')).toBeVisible()
  await expect(within(panel).getByText('迅雷')).toBeVisible()
  await expect(within(panel).queryByRole('combobox', { name: '选择要预览的字幕' })).not.toBeInTheDocument()
  await expect(within(panel).queryByLabelText('播放使用的字幕')).not.toBeInTheDocument()
  await expect(within(panel).queryByText(/共 .* 段字幕/)).not.toBeInTheDocument()
})

Default.test('switches reading views with the standard tab keyboard controls', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const transcript = canvas.getByRole('tab', { name: '时间轴' })
  await waitFor(() => expect(transcript).toBeEnabled())
  transcript.focus()
  await userEvent.keyboard('{ArrowRight}')
  await expect(canvas.getByRole('tab', { name: '原文' })).toHaveFocus()
  await expect(canvas.getByRole('tab', { name: '原文' })).toHaveAttribute('aria-selected', 'true')
  await expect(canvas.getByRole('tabpanel')).toHaveTextContent('00:01:08,500 --> 00:01:11,200')
  await userEvent.keyboard('{Home}')
  await expect(transcript).toHaveFocus()
  await expect(transcript).toHaveAttribute('aria-selected', 'true')
  await userEvent.keyboard('{ArrowLeft}')
  await expect(canvas.getByRole('tab', { name: '原文' })).toHaveFocus()
  await expect(canvas.getByRole('tab', { name: '原文' })).toHaveAttribute('aria-selected', 'true')
  await userEvent.keyboard('{ArrowRight}')
  await expect(transcript).toHaveFocus()
  await expect(transcript).toHaveAttribute('aria-selected', 'true')
  await userEvent.keyboard('{End}')
  await expect(canvas.getByRole('tab', { name: '原文' })).toHaveFocus()
  await expect(canvas.getByRole('tab', { name: '原文' })).toHaveAttribute('aria-selected', 'true')
})

Default.test('reads multiline subtitles and their plain text', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const panel = canvas.getByRole('complementary', { name: '字幕预览' })
  const content = within(panel).getByRole('tabpanel')
  await waitFor(() => expect(content).toHaveAttribute('aria-busy', 'false'))
  await expect(content).toHaveTextContent('Do you remember the first time we came here?')
  await expect(within(panel).getByRole('tab', { name: '时间轴' })).toHaveAttribute('aria-selected', 'true')
  await userEvent.click(within(panel).getByRole('tab', { name: '原文' }))
  await expect(content).toHaveTextContent('00:01:08,500 --> 00:01:11,200')
  await expect(content).toHaveTextContent('The wind was just like this.')
  await expect(within(panel).getByRole('tab', { name: '原文' })).toHaveAttribute('aria-selected', 'true')
  await expect(within(content).queryByRole('button', { name: /^跳转到/ })).not.toBeInTheDocument()
  await expect(within(panel).getByRole('heading', { name: '海边来信.双语.srt' })).toBeVisible()
})

Default.test('focuses the close action and closes with Escape', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  await waitFor(() => expect(canvas.getByRole('button', { name: '关闭字幕预览' })).toHaveFocus())
  await userEvent.keyboard('{Escape}')
  await expect(canvas.getByRole('status')).toHaveTextContent('已关闭字幕预览')
})

export const Player = meta.story({ name: '播放器中的预览', args: { canApply: true, canSeek: true, canReturn: true, currentTime: 68.5 } })

Player.test('seeks to the cue start with the mouse and keyboard and highlights the current line', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const first = await canvas.findByRole('button', { name: /^使用并跳转到 00:01:08\.500/ })
  await expect(within(first).getByText('使用并跳转')).toBeVisible()
  await expect(first).not.toHaveAttribute('aria-current')
  await userEvent.click(first)
  await expect(first).toHaveAttribute('aria-current', 'time')
  await expect(canvas.getByLabelText('跳转位置')).toHaveTextContent('68.5')
  const second = canvas.getByRole('button', { name: /^跳转到 00:01:12\.040/ })
  await expect(within(second).getByText('跳转')).toBeVisible()
  second.focus()
  await userEvent.keyboard('{Enter}')
  await expect(canvas.getByLabelText('跳转位置')).toHaveTextContent('72.04')
  await expect(second).toHaveAttribute('aria-current', 'time')
  await expect(first).not.toHaveAttribute('aria-current')
  await expect(canvas.getByLabelText('当前字幕')).toHaveTextContent('dual')
})

Player.test('seeks by clicking the timeline text and keeps plain text available for reading', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const line = await canvas.findByText(/你还记得第一次来这里的时候吗？\s*Do you remember/)
  await expect(line.closest('button')).not.toBeNull()
  await userEvent.click(line)
  await expect(canvas.getByLabelText('跳转位置')).toHaveTextContent('68.5')
  await expect(canvas.getByRole('heading', { name: '海边来信.双语.srt' })).toBeVisible()
  await expect(canvas.getByLabelText('当前字幕')).toHaveTextContent('dual')
  await userEvent.click(canvas.getByRole('tab', { name: '原文' }))
  await expect(canvas.getByRole('tabpanel').querySelector('button')).toBeNull()
  await expect(canvas.getByRole('tabpanel')).toHaveTextContent('Do you remember')
})

Player.test('returns to the list without treating return as closing the reader', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const back = canvas.getByRole('button', { name: '返回字幕列表' })
  back.focus()
  await userEvent.keyboard('{Enter}')
  await expect(canvas.getByText('已返回字幕列表')).toBeVisible()
})

Player.test('closes the reading panel with Escape', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  await waitFor(() => expect(canvas.getByRole('button', { name: '关闭字幕内容面板' })).toHaveFocus())
  await userEvent.keyboard('{Escape}')
  await expect(canvas.getByText('已关闭字幕预览')).toBeVisible()
})

export const AssTimeline = Player.extend({ name: 'ASS 时间轴', args: { previewId: 'ass' } })
export const SsaTimeline = Player.extend({ name: 'SSA 时间轴', args: { previewId: 'ssa' } })

async function checkAuthoredTimeline(canvasElement: HTMLElement) {
  const canvas = within(canvasElement)
  const first = await canvas.findByText('你好,朋友 Hello, friend')
  await expect(canvas.getByRole('tab', { name: '时间轴' })).toHaveAttribute('aria-selected', 'true')
  await expect(canvas.getAllByRole('listitem')).toHaveLength(3)
  await expect(canvas.getByRole('tabpanel')).not.toHaveTextContent('m 0 0 l 20 20')
  await userEvent.click(first)
  await expect(canvas.getByLabelText('跳转位置')).toHaveTextContent('68.5')
  for (const cue of canvas.getAllByRole('button', { name: '跳转到 00:01:08.500' }))
    await expect(cue).toHaveAttribute('aria-current', 'time')
  const next = canvas.getByRole('button', { name: '跳转到 00:01:12.040' })
  next.focus()
  await userEvent.keyboard('{Enter}')
  await expect(canvas.getByLabelText('跳转位置')).toHaveTextContent('72.04')
  await expect(next).toHaveAttribute('aria-current', 'time')
  await userEvent.click(canvas.getByRole('tab', { name: '原文' }))
  await expect(canvas.getByRole('tabpanel')).toHaveTextContent('[Script Info]')
  await expect(canvas.getByRole('tabpanel')).toHaveTextContent('m 0 0 l 20 20')
  await expect(canvas.getByRole('tabpanel')).toHaveTextContent('不显示的注释')
  await userEvent.click(canvas.getByRole('tab', { name: '时间轴' }))
  await expect(canvas.getByRole('button', { name: '跳转到 00:01:12.040' })).toHaveAttribute('aria-current', 'time')
}

AssTimeline.test('reads dialogue, seeks with overlapping cues and preserves the original script', async ({ canvasElement }) => {
  await checkAuthoredTimeline(canvasElement)
})

SsaTimeline.test('reads legacy dialogue, seeks with overlapping cues and preserves the original script', async ({ canvasElement }) => {
  await checkAuthoredTimeline(canvasElement)
})

export const SeekUnavailable = Player.extend({ name: '暂时无法跳转', args: { seekDisabled: true } })

SeekUnavailable.test('keeps unavailable cue actions focusable without seeking', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const cue = await canvas.findByRole('button', { name: /^使用并跳转到 00:01:08\.500/ })
  await expect(cue).toHaveAttribute('aria-disabled', 'true')
  // 暂时不能跳转时仍需保持整份台词的阅读亮度。
  for (const line of canvas.getAllByRole('button', { name: /^使用并跳转到/ }))
    await expect(line).toHaveStyle({ opacity: '1' })
  cue.focus()
  await userEvent.keyboard('{Enter}')
  await expect(cue).toHaveFocus()
  await expect(canvas.getByLabelText('跳转位置')).toHaveTextContent('未跳转')
})

Player.test('only uses the previewed subtitle after an explicit action', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const current = canvas.getByLabelText('当前字幕')
  const apply = canvas.getByRole('button', { name: '使用此字幕' })
  await waitFor(() => expect(apply).toBeEnabled())
  await expect(current).toHaveTextContent('zh')
  const first = canvas.getByRole('button', { name: /^使用并跳转到 00:01:08\.500/ })
  await expect(first).not.toHaveAttribute('aria-current')
  await userEvent.click(apply)
  await expect(current).toHaveTextContent('dual')
  await expect(first).toHaveAttribute('aria-current', 'time')
  await expect(canvas.getByRole('button', { name: '使用中' })).toHaveAttribute('aria-disabled', 'true')
  await expect(canvas.getByRole('button', { name: '使用中' })).toBeEnabled()
  await expect(canvas.getByRole('complementary', { name: '字幕预览' })).toBeVisible()
})

export const InUse = Player.extend({ name: '使用中的字幕时间轴', args: { previewId: 'zh' } })

InUse.test('shows the current cue immediately and preserves its emphasis while hovered', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const first = await canvas.findByRole('button', { name: /^跳转到 00:01:08\.500/ })
  await expect(first).toHaveAttribute('aria-current', 'time')
  await expect(within(first).getByText('当前')).toBeVisible()
  await userEvent.hover(first)
  await expect(first).toHaveAttribute('aria-current', 'time')
  await expect(within(first).getByText('当前')).toBeVisible()
})

export const BetweenCues = InUse.extend({ name: '台词间隔中的播放位置', args: { currentTime: 71.5 } })

BetweenCues.test('marks the gap until seeking to the next cue', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const position = await canvas.findByRole('img', { name: '播放位置，等待下一句' })
  await expect(position).toHaveAttribute('aria-current', 'time')
  await expect(position).toHaveTextContent('')
  const first = canvas.getByRole('button', { name: /^跳转到 00:01:08\.500/ })
  await expect(first).not.toHaveAttribute('aria-current')
  await expect(first.closest('li')).toContainElement(position)
  const next = canvas.getByRole('button', { name: /^跳转到 00:01:12\.040/ })
  const nextTop = next.getBoundingClientRect().top
  await expect(nextTop - first.getBoundingClientRect().bottom).toBeLessThanOrEqual(1)
  const marker = position.getBoundingClientRect()
  await expect(Math.abs((marker.top + marker.bottom) / 2 - nextTop)).toBeLessThanOrEqual(1)
  const nextCue = canvas.getByRole('button', { name: /^跳转到 00:01:12\.040/ })
  nextCue.focus()
  await userEvent.keyboard('{Enter}')
  await expect(nextCue).toHaveAttribute('aria-current', 'time')
  await expect(nextCue.getBoundingClientRect().top).toBe(nextTop)
  await expect(canvas.queryByRole('img', { name: '播放位置，等待下一句' })).not.toBeInTheDocument()
})

export const LocateCurrent = InUse.extend({ name: '长时间轴定位当前台词', args: { fixture: 'long', currentTime: 900.5 } })

async function checkCurrentPositionCentered(canvasElement: HTMLElement) {
  const canvas = within(canvasElement)
  const locate = await canvas.findByRole('button', { name: '定位当前' })
  const content = canvas.getByRole('tabpanel')
  const target = content.querySelector<HTMLElement>('[aria-current="time"]')!
  const pageScroll = window.scrollY
  const assertCentered = () => {
    const bounds = content.getBoundingClientRect()
    const current = target.getBoundingClientRect()
    expect(Math.abs((current.top + current.bottom - bounds.top - bounds.bottom) / 2)).toBeLessThan(2)
  }
  await waitFor(assertCentered)
  await expect(canvas.getByRole('button', { name: '关闭字幕内容面板' })).toHaveFocus()
  content.scrollTop = 0
  await expect(target.getBoundingClientRect().top).toBeGreaterThan(content.getBoundingClientRect().bottom)
  await userEvent.click(locate)
  await waitFor(assertCentered)
  await expect(locate).toHaveFocus()
  content.scrollTop = content.scrollHeight
  await userEvent.keyboard('{Enter}')
  await waitFor(assertCentered)
  await expect(window.scrollY).toBe(pageScroll)
  await expect(canvas.getByLabelText('跳转位置')).toHaveTextContent('未跳转')
}

LocateCurrent.test('centers the current cue with mouse or keyboard without seeking or scrolling the page', async ({ canvasElement }) => {
  await checkCurrentPositionCentered(canvasElement)
})

export const LocateBetweenCues = LocateCurrent.extend({ name: '长时间轴定位台词间隔', args: { currentTime: 901.5 } })

LocateBetweenCues.test('centers the current gap marker without seeking', async ({ canvasElement }) => {
  await checkCurrentPositionCentered(canvasElement)
})

LocateCurrent.test('centers again when returning to the active timeline and preserves scrolling as playback advances', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const content = canvas.getByRole('tabpanel')
  await canvas.findByRole('button', { name: '定位当前' })
  await userEvent.click(canvas.getByRole('tab', { name: '原文' }))
  await userEvent.click(canvas.getByRole('tab', { name: '时间轴' }))
  const assertCentered = () => {
    const target = content.querySelector<HTMLElement>('[aria-current="time"]')!
    const bounds = content.getBoundingClientRect()
    const current = target.getBoundingClientRect()
    expect(Math.abs((current.top + current.bottom - bounds.top - bounds.bottom) / 2)).toBeLessThan(2)
  }
  await waitFor(assertCentered)
  content.scrollTop = 0
  await userEvent.click(canvas.getByRole('button', { name: '前进 1 分钟' }))
  await waitFor(() => expect(content.querySelector('[aria-current="time"]')).toHaveTextContent('第 17 句台词'))
  await expect(content.scrollTop).toBe(0)
})

export const OtherFormat = meta.story({ name: '无法解析的原文', args: { previewId: 'other' } })

OtherFormat.test('shows unrecognized timing as inert original text', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  await waitFor(() => expect(canvas.getByRole('tabpanel')).toHaveTextContent('[Script Info]'))
  await expect(canvas.getByRole('tab', { name: '时间轴' })).toBeDisabled()
  await expect(canvas.getByRole('tab', { name: '原文' })).toHaveAttribute('aria-selected', 'true')
  const original = canvas.getByRole('tab', { name: '原文' })
  original.focus()
  for (const key of ['{ArrowLeft}', '{ArrowRight}', '{Home}', '{End}']) {
    await userEvent.keyboard(key)
    await expect(original).toHaveFocus()
    await expect(original).toHaveAttribute('aria-selected', 'true')
    await expect(canvas.getByRole('tab', { name: '时间轴' })).toBeDisabled()
  }
})

export const Failed = meta.story({ name: '加载失败与重试', args: { fixture: 'failed' }, parameters: { controls: { disable: true } } })

Failed.test('retries the same subtitle after a read failure', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  await waitFor(() => expect(canvas.getByRole('alert')).toHaveTextContent('字幕加载失败，请重试'))
  await userEvent.click(canvas.getByRole('button', { name: '重试' }))
  await waitFor(() => expect(canvas.getByRole('tabpanel')).toHaveTextContent('The wind was just like this.'))
  await expect(canvas.queryByRole('alert')).not.toBeInTheDocument()
})

export const Empty = meta.story({ name: '空字幕', args: { fixture: 'empty' }, parameters: { controls: { disable: true } } })
