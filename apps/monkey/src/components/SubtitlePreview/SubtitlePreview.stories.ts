import { expect, fireEvent, spyOn, userEvent, waitFor, within } from 'storybook/test'
import { ref, watch } from 'vue'
import encodingCases from '@/utils/__tests__/fixtures/subtitles/encoding/cases.json'
import gbkFixtureUrl from '@/utils/__tests__/fixtures/subtitles/encoding/gbk.srt?url'
import integrityCases from '@/utils/__tests__/fixtures/subtitles/integrity/cases.json'
import damagedFixtureUrl from '@/utils/__tests__/fixtures/subtitles/integrity/damaged-utf8.ssa?url'
import metadataFixtureUrl from '@/utils/__tests__/fixtures/subtitles/integrity/metadata-only-utf8.ssa?url'
import { decodeSubtitleText } from '@/utils/encoding'
import preview from '../../../.storybook/preview'
import { assTimeline, ssaTimeline } from './fixtures/ass'
import SubtitlePreview from './SubtitlePreview'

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
  other: '[Script Info]\nTitle: 海边来信\n\n[Events]\nDialogue: 0,unknown,0:01:11.20,Default,,0,0,0,,你还记得第一次来这里的时候吗？',
}

const longTranscript = Array.from({ length: 1000 }, (_, index) => {
  const hour = String(Math.floor(index / 60)).padStart(2, '0')
  const minute = String(index % 60).padStart(2, '0')
  const extra = index === 2 ? `\n${'这是较长的字幕内容，需要在窄屏下换行。'.repeat(5)}` : ''
  return `${index + 1}\n${hour}:${minute}:00,000 --> ${hour}:${minute}:01,000\n第 ${index + 1} 句台词${extra}`
}).join('\n\n')

const meta = preview.type<{ args: { fixture: 'ready' | 'failed' | 'empty' | 'long' | 'gbk' | 'damaged' | 'metadata' } }>().meta({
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
        if (args.fixture === 'gbk')
          return (await fetch(gbkFixtureUrl)).blob()
        if (args.fixture === 'damaged' || args.fixture === 'metadata')
          return (await fetch(args.fixture === 'damaged' ? damagedFixtureUrl : metadataFixtureUrl)).blob()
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

Default.test('switches reading views with the keyboard', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const toggle = await canvas.findByRole('button', { name: '显示原文' })
  toggle.focus()
  await userEvent.keyboard('{Enter}')
  await expect(canvas.getByRole('button', { name: '显示时间轴' })).toHaveFocus()
  await expect(canvas.getByRole('region', { name: '字幕正文' })).toHaveTextContent('00:01:08,500 --> 00:01:11,200')
  await userEvent.keyboard('{Enter}')
  await expect(canvas.getByRole('button', { name: '显示原文' })).toHaveFocus()
})

Default.test('reads multiline subtitles and their plain text', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const panel = canvas.getByRole('complementary', { name: '字幕预览' })
  const content = within(panel).getByRole('region', { name: '字幕正文' })
  await waitFor(() => expect(content).toHaveAttribute('aria-busy', 'false'))
  await expect(content).toHaveTextContent('Do you remember the first time we came here?')
  await expect(within(panel).getByRole('button', { name: '显示原文' })).toBeVisible()
  await userEvent.click(within(panel).getByRole('button', { name: '显示原文' }))
  await expect(content).toHaveTextContent('00:01:08,500 --> 00:01:11,200')
  await expect(content).toHaveTextContent('The wind was just like this.')
  await expect(within(panel).getByRole('button', { name: '显示时间轴' })).toBeVisible()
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

Player.test('searches the timeline without changing playback and navigates matches', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const search = await canvas.findByRole('button', { name: '搜索台词' })
  await expect(canvas.queryByRole('textbox', { name: '搜索台词' })).not.toBeInTheDocument()
  await userEvent.click(search)
  const input = canvas.getByRole('textbox', { name: '搜索台词' })
  await expect(input).toHaveFocus()
  await userEvent.type(input, 'the')
  await expect(canvas.getByRole('status', { name: '搜索匹配数' })).toHaveTextContent('1 / 2')
  await waitFor(() => expect([...canvas.getByRole('region', { name: '字幕正文' }).querySelectorAll('mark')].map(mark => mark.textContent)).toEqual(['the', 'The']))
  await expect(canvas.getByLabelText('跳转位置')).toHaveTextContent('未跳转')
  await userEvent.keyboard('{Enter}')
  await expect(canvas.getByRole('status', { name: '搜索匹配数' })).toHaveTextContent('2 / 2')
  await userEvent.keyboard('{Shift>}{Enter}{/Shift}')
  await expect(canvas.getByRole('status', { name: '搜索匹配数' })).toHaveTextContent('1 / 2')
  await userEvent.clear(input)
  await userEvent.type(input, '没有匹配')
  await expect(canvas.getByRole('status', { name: '搜索匹配数' })).toHaveTextContent('0 / 0')
  await expect(canvas.getByRole('button', { name: '下一处匹配' })).toBeDisabled()
  await userEvent.keyboard('{Escape}')
  await expect(search).toHaveFocus()
  await expect(canvas.getByRole('complementary', { name: '字幕预览' })).toBeVisible()
})

Player.test('keeps the subtitle query during IME Escape and closes search after composition ends', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const search = await canvas.findByRole('button', { name: '搜索台词' })
  await userEvent.click(search)
  const input = canvas.getByRole('textbox', { name: '搜索台词' })
  await userEvent.type(input, 'the')

  for (const source of ['event', 'composition', 'keyCode']) {
    if (source !== 'event')
      input.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))
    if (source === 'keyCode')
      input.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }))
    const escape = new KeyboardEvent('keydown', {
      key: 'Escape',
      bubbles: true,
      cancelable: true,
      isComposing: source === 'event',
      keyCode: source === 'keyCode' ? 229 : 27,
    })
    input.dispatchEvent(escape)
    await expect(escape.defaultPrevented).toBe(false)
    await expect(input).toHaveValue('the')
    await expect(input).toHaveFocus()
    await expect(search).toHaveAttribute('aria-expanded', 'true')
    await expect(canvas.getByRole('status', { name: '搜索匹配数' })).toHaveTextContent('1 / 2')
    input.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }))
    input.dispatchEvent(new KeyboardEvent('keyup', { key: 'Escape', bubbles: true }))
  }

  await userEvent.keyboard('{Escape}')
  await expect(canvas.queryByRole('textbox', { name: '搜索台词' })).not.toBeInTheDocument()
  await expect(search).toHaveFocus()
  await expect(canvas.getByRole('complementary', { name: '字幕预览' })).toBeVisible()
  await userEvent.keyboard('{Escape}')
  await expect(canvas.getByText('已关闭字幕预览')).toBeVisible()
})

Player.test('seeks to the cue start with the mouse and keyboard and highlights the current line', async ({ canvasElement }) => {
  const { page } = await import('vitest/browser')
  const canvas = within(canvasElement)
  const first = await canvas.findByRole('button', { name: /^使用并跳转到 00:01:08\.500/ })
  await page.elementLocator(canvas.getByRole('heading', { name: '字幕内容' })).hover()
  await expect(first).not.toBeVisible()
  const row = first.closest('li')!
  await page.elementLocator(row).hover()
  await expect(first).toBeVisible()
  await expect(first).toHaveTextContent('跳转')
  const rowBounds = row.getBoundingClientRect()
  const buttonBounds = first.getBoundingClientRect()
  await expect(Math.abs((rowBounds.top + rowBounds.bottom - buttonBounds.top - buttonBounds.bottom) / 2)).toBeLessThan(1)
  await expect(first.closest('li')).not.toHaveAttribute('aria-current')
  await userEvent.click(first)
  await expect(first.closest('li')).toHaveAttribute('aria-current', 'time')
  await expect(canvas.getByLabelText('跳转位置')).toHaveTextContent('68.5')
  const second = canvas.getByRole('button', { name: /^跳转到 00:01:12\.040/ })
  second.focus()
  await userEvent.keyboard('{Enter}')
  await expect(canvas.getByLabelText('跳转位置')).toHaveTextContent('72.04')
  await expect(second.closest('li')).toHaveAttribute('aria-current', 'time')
  await expect(first.closest('li')).not.toHaveAttribute('aria-current')
  await expect(canvas.getByLabelText('当前字幕')).toHaveTextContent('dual')
})

Player.test('only seeks with the button and keeps plain text available for reading', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const line = await canvas.findByText(/你还记得第一次来这里的时候吗？\s*Do you remember/)
  await expect(line.closest('button')).toBeNull()
  await userEvent.click(line)
  await expect(canvas.getByLabelText('跳转位置')).toHaveTextContent('未跳转')
  await userEvent.click(canvas.getByRole('button', { name: '使用并跳转到 00:01:08.500' }))
  await expect(canvas.getByLabelText('跳转位置')).toHaveTextContent('68.5')
  await expect(canvas.getByRole('heading', { name: '海边来信.双语.srt' })).toBeVisible()
  await expect(canvas.getByLabelText('当前字幕')).toHaveTextContent('dual')
  await userEvent.click(canvas.getByRole('button', { name: '显示原文' }))
  await expect(canvas.getByRole('region', { name: '字幕正文' }).querySelector('button')).toBeNull()
  await expect(canvas.getByRole('region', { name: '字幕正文' })).toHaveTextContent('Do you remember')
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
  await expect(canvas.getByRole('button', { name: '显示原文' })).toBeVisible()
  await expect(canvas.getAllByRole('listitem')).toHaveLength(3)
  await expect(canvas.getByRole('region', { name: '字幕正文' })).not.toHaveTextContent('m 0 0 l 20 20')
  await userEvent.click(within(first.closest('li')!).getByRole('button', { name: '使用并跳转到 00:01:08.500' }))
  await expect(canvas.getByLabelText('跳转位置')).toHaveTextContent('68.5')
  for (const cue of canvas.getAllByRole('button', { name: '跳转到 00:01:08.500' }))
    await expect(cue.closest('li')).toHaveAttribute('aria-current', 'time')
  const next = canvas.getByRole('button', { name: '跳转到 00:01:12.040' })
  next.focus()
  await userEvent.keyboard('{Enter}')
  await expect(canvas.getByLabelText('跳转位置')).toHaveTextContent('72.04')
  await expect(next.closest('li')).toHaveAttribute('aria-current', 'time')
  await userEvent.click(canvas.getByRole('button', { name: '显示原文' }))
  await expect(canvas.getByRole('region', { name: '字幕正文' })).toHaveTextContent('[Script Info]')
  await expect(canvas.getByRole('region', { name: '字幕正文' })).toHaveTextContent('m 0 0 l 20 20')
  await expect(canvas.getByRole('region', { name: '字幕正文' })).toHaveTextContent('不显示的注释')
  await userEvent.click(canvas.getByRole('button', { name: '显示时间轴' }))
  await expect(canvas.getByRole('button', { name: '跳转到 00:01:12.040' }).closest('li')).toHaveAttribute('aria-current', 'time')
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
  for (const line of canvas.getAllByRole('listitem'))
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
  await expect(first.closest('li')).not.toHaveAttribute('aria-current')
  await userEvent.click(apply)
  await expect(current).toHaveTextContent('dual')
  await expect(first.closest('li')).toHaveAttribute('aria-current', 'time')
  await expect(canvas.getByRole('button', { name: '使用中' })).toHaveAttribute('aria-disabled', 'true')
  await expect(canvas.getByRole('button', { name: '使用中' })).toBeEnabled()
  await expect(canvas.getByRole('complementary', { name: '字幕预览' })).toBeVisible()
})

export const InUse = Player.extend({ name: '使用中的字幕时间轴', args: { previewId: 'zh' } })

InUse.test('shows the current cue immediately and preserves its emphasis while hovered', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const first = await canvas.findByRole('button', { name: /^跳转到 00:01:08\.500/ })
  await expect(first.closest('li')).toHaveAttribute('aria-current', 'time')
  await expect(within(first).queryByText('当前')).not.toBeInTheDocument()
  await userEvent.hover(first)
  await expect(first.closest('li')).toHaveAttribute('aria-current', 'time')
  await expect(within(first).queryByText('当前')).not.toBeInTheDocument()
})

export const BetweenCues = InUse.extend({ name: '台词间隔中的播放位置', args: { currentTime: 71.5 } })

BetweenCues.test('marks the gap until seeking to the next cue', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const position = await canvas.findByRole('img', { name: '播放位置，等待下一句' })
  await expect(position).toHaveAttribute('aria-current', 'time')
  await expect(position).toHaveTextContent('')
  const first = canvas.getByRole('button', { name: /^跳转到 00:01:08\.500/ })
  await expect(first.closest('li')).not.toHaveAttribute('aria-current')
  const next = canvas.getByRole('button', { name: /^跳转到 00:01:12\.040/ })
  await expect(next.closest('li')).toContainElement(position)
  await waitFor(() => {
    const nextTop = next.closest('li')!.getBoundingClientRect().top
    const marker = position.getBoundingClientRect()
    expect(Math.abs(nextTop - first.closest('li')!.getBoundingClientRect().bottom)).toBeLessThanOrEqual(1)
    expect(Math.abs((marker.top + marker.bottom) / 2 - nextTop)).toBeLessThanOrEqual(1)
    const row = next.closest('li')!.getBoundingClientRect()
    expect(Math.abs(marker.left - row.left)).toBeLessThanOrEqual(1)
    expect(Math.abs(marker.right - row.right)).toBeLessThanOrEqual(1)
  })
  const nextTop = next.closest('li')!.getBoundingClientRect().top
  const nextCue = canvas.getByRole('button', { name: /^跳转到 00:01:12\.040/ })
  nextCue.focus()
  await userEvent.keyboard('{Enter}')
  await expect(nextCue.closest('li')).toHaveAttribute('aria-current', 'time')
  await expect(nextCue.closest('li')!.getBoundingClientRect().top).toBe(nextTop)
  await expect(canvas.queryByRole('img', { name: '播放位置，等待下一句' })).not.toBeInTheDocument()
})

export const LocateCurrent = InUse.extend({ name: '长时间轴定位当前台词', args: { fixture: 'long', currentTime: 900.5 } })

LocateCurrent.test('searches beyond rendered cues and wraps without seeking', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const content = canvas.getByRole('region', { name: '字幕正文' })
  const locate = await canvas.findByRole('button', { name: '定位当前' })
  locate.focus()
  await userEvent.keyboard('{Control>}f{/Control}')
  const input = canvas.getByRole('textbox', { name: '搜索台词' })
  await expect(input).toHaveFocus()
  await userEvent.type(input, '台词')
  await expect(canvas.getByRole('status', { name: '搜索匹配数' })).toHaveTextContent('1 / 1000')
  await userEvent.click(canvas.getByRole('button', { name: '上一处匹配' }))
  await expect(canvas.getByRole('status', { name: '搜索匹配数' })).toHaveTextContent('1000 / 1000')
  await waitFor(() => expect(content.querySelector('li[aria-posinset="1000"]')).toBeVisible())
  await expect(within(content).getAllByRole('listitem').length).toBeLessThan(40)
  await expect(canvas.getByLabelText('跳转位置')).toHaveTextContent('未跳转')
  await userEvent.clear(input)
  await userEvent.type(input, '这是')
  await expect(canvas.getByRole('status', { name: '搜索匹配数' })).toHaveTextContent('1 / 5')
  await userEvent.click(canvas.getByRole('button', { name: '下一处匹配' }))
  await expect(canvas.getByRole('status', { name: '搜索匹配数' })).toHaveTextContent('2 / 5')
  await waitFor(() => expect(content.querySelector('mark[data-match-index="1"]')).toBeVisible())
  await userEvent.click(canvas.getByRole('button', { name: '显示原文' }))
  await expect(canvas.queryByRole('textbox', { name: '搜索台词' })).not.toBeInTheDocument()
  await expect(canvas.queryByRole('button', { name: '搜索台词' })).not.toBeInTheDocument()
})

async function checkCurrentPositionCentered(canvasElement: HTMLElement) {
  const canvas = within(canvasElement)
  const locate = await canvas.findByRole('button', { name: '定位当前' })
  const content = canvas.getByRole('region', { name: '字幕正文' })
  const pageScroll = window.scrollY
  const assertCentered = () => {
    const bounds = content.getBoundingClientRect()
    const target = content.querySelector<HTMLElement>('[aria-current="time"]')!
    expect(target).not.toBeNull()
    const current = target.getBoundingClientRect()
    expect(Math.abs((current.top + current.bottom - bounds.top - bounds.bottom) / 2)).toBeLessThan(2)
  }
  await waitFor(assertCentered)
  await expect(canvas.getByRole('button', { name: '关闭字幕内容面板' })).toHaveFocus()
  fireEvent.wheel(content, { deltaY: -500 })
  content.scrollTop = 0
  await waitFor(() => expect(content.querySelector('[aria-current="time"]')).toBeNull())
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
  const content = canvas.getByRole('region', { name: '字幕正文' })
  await canvas.findByRole('button', { name: '定位当前' })
  await userEvent.click(canvas.getByRole('button', { name: '显示原文' }))
  await userEvent.click(canvas.getByRole('button', { name: '显示时间轴' }))
  const assertCentered = () => {
    const target = content.querySelector<HTMLElement>('[aria-current="time"]')!
    const bounds = content.getBoundingClientRect()
    const current = target.getBoundingClientRect()
    expect(Math.abs((current.top + current.bottom - bounds.top - bounds.bottom) / 2)).toBeLessThan(2)
  }
  await waitFor(assertCentered)
  fireEvent.wheel(content, { deltaY: -500 })
  content.scrollTop = 0
  await userEvent.click(canvas.getByRole('button', { name: '前进 1 分钟' }))
  await waitFor(() => expect(content.querySelector('[aria-current="time"]')).toBeNull())
  await expect(content.scrollTop).toBe(0)
  await userEvent.click(canvas.getByRole('button', { name: '定位当前' }))
  await waitFor(() => expect(content.querySelector('[aria-current="time"]')).toHaveTextContent('第 17 句台词'))
})

LocateCurrent.test('renders only nearby cues, reaches the end and keeps keyboard traversal across the rendered range', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const content = canvas.getByRole('region', { name: '字幕正文' })
  await canvas.findByRole('button', { name: '定位当前' })
  await waitFor(() => expect(within(content).getAllByRole('listitem').length).toBeLessThan(40))
  content.scrollTop = content.scrollHeight
  await waitFor(() => expect(within(content).getByText('第 1000 句台词')).toBeVisible())
  const last = within(content).getByText('第 1000 句台词').closest('li')!
  await expect(last).toHaveAttribute('aria-posinset', '1000')
  await expect(last).toHaveAttribute('aria-setsize', '1000')
  content.scrollTop = 0
  await waitFor(() => expect(within(content).getByText('第 1 句台词')).toBeVisible())
  const first = within(content).getByText('第 1 句台词').closest('li')!
  const multiLine = within(content).getByText(/第 3 句台词/).closest('li')!
  const following = within(content).getByText('第 4 句台词').closest('li')!
  await waitFor(() => {
    expect(multiLine.getBoundingClientRect().height).toBeGreaterThan(first.getBoundingClientRect().height)
    expect(Math.abs(multiLine.getBoundingClientRect().bottom - following.getBoundingClientRect().top)).toBeLessThan(2)
  })
  const rows = within(content).getAllByRole('listitem')
  const lastRendered = rows[rows.length - 1]!
  const nextPosition = Number(lastRendered.getAttribute('aria-posinset')) + 1
  within(lastRendered).getByRole('button').focus()
  await userEvent.keyboard('{Tab}')
  await waitFor(() => expect(document.activeElement?.closest('li')).toHaveAttribute('aria-posinset', String(nextPosition)))
})

export const OtherFormat = meta.story({ name: '无法解析的原文', args: { previewId: 'other' } })

export const LegacyEncoding = meta.story({ name: 'GBK 原始字幕', args: { fixture: 'gbk', previewId: 'zh' } })

export const DamagedText = meta.story({
  name: '正文部分损坏',
  parameters: { controls: { disable: true } },
  args: {
    fixture: 'damaged',
    items: [{ id: 'damaged', label: '虚构纸船练习.ssa', format: 'ssa', source: 'Thunder' }],
    previewId: 'damaged',
    canApply: true,
  },
})

export const MetadataOnly = meta.story({
  name: '正文完整的异常元数据',
  parameters: { controls: { disable: true } },
  args: {
    fixture: 'metadata',
    items: [{ id: 'metadata', label: '虚构纸船练习.ssa', format: 'ssa', source: 'Thunder' }],
    previewId: 'metadata',
  },
})

DamagedText.test('warns about damaged dialogue while allowing reading, use and original download', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const sample = integrityCases.find(sample => sample.id === 'damaged')!
  const warning = await canvas.findByText('部分文字可能已损坏。可尝试其他版本，或下载原文件。')
  await expect(warning).toHaveAttribute('role', 'status')
  await expect(canvas.getByRole('region', { name: '字幕正文' })).toHaveTextContent(sample.firstDialogue)
  const apply = canvas.getByRole('button', { name: '使用此字幕' })
  await expect(apply).toBeEnabled()

  const source = await (await fetch(damagedFixtureUrl)).arrayBuffer()
  const createObjectURL = spyOn(URL, 'createObjectURL')
  const click = spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
  try {
    await userEvent.click(canvas.getByRole('button', { name: '下载' }))
    await expect(createObjectURL).toHaveBeenCalledOnce()
    const downloaded = createObjectURL.mock.calls[0]![0]
    if (!(downloaded instanceof Blob))
      throw new Error('字幕下载未使用文件 Blob')
    await expect(new Uint8Array(await downloaded.arrayBuffer())).toEqual(new Uint8Array(source))
  }
  finally {
    createObjectURL.mockRestore()
    click.mockRestore()
  }
  await userEvent.click(apply)
  await expect(canvas.getByLabelText('当前字幕')).toHaveTextContent('damaged')
})

MetadataOnly.test('keeps complete dialogue free of warnings about damaged metadata', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const sample = integrityCases.find(sample => sample.id === 'metadata')!
  await waitFor(() => expect(canvas.getByRole('region', { name: '字幕正文' })).toHaveTextContent(sample.firstDialogue))
  await expect(canvas.queryByText('部分文字可能已损坏。可尝试其他版本，或下载原文件。')).not.toBeInTheDocument()
})

LegacyEncoding.test('decodes legacy dialogue and downloads the original bytes', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const sample = encodingCases.find(sample => sample.encoding === 'gbk')!
  await expect(await canvas.findByText(sample.dialogue)).toBeVisible()
  const source = await (await fetch(gbkFixtureUrl)).arrayBuffer()
  const createObjectURL = spyOn(URL, 'createObjectURL')
  const click = spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
  try {
    await userEvent.click(canvas.getByRole('button', { name: '下载' }))
    await expect(createObjectURL).toHaveBeenCalledOnce()
    const downloaded = createObjectURL.mock.calls[0]![0]
    await expect(downloaded).toBeInstanceOf(Blob)
    if (!(downloaded instanceof Blob))
      throw new Error('字幕下载未使用文件 Blob')
    await expect(new Uint8Array(await downloaded.arrayBuffer())).toEqual(new Uint8Array(source))
  }
  finally {
    createObjectURL.mockRestore()
    click.mockRestore()
  }
})

LegacyEncoding.test('decodes the complete encoding fixture matrix in the browser', async () => {
  for (const sample of encodingCases) {
    const url = new URL(`../../utils/__tests__/fixtures/subtitles/encoding/${sample.file}`, import.meta.url)
    const response = await fetch(url)
    await expect(response.ok, sample.file).toBe(true)
    const raw = new Blob([await response.arrayBuffer()], { type: sample.contentType })
    await expect(await decodeSubtitleText(raw), sample.file).toBe(sample.text)
  }
})

OtherFormat.test('shows unrecognized timing as inert original text', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  await waitFor(() => expect(canvas.getByRole('region', { name: '字幕正文' })).toHaveTextContent('[Script Info]'))
  await expect(canvas.queryByRole('button', { name: /显示(?:原文|时间轴)/ })).not.toBeInTheDocument()
})

export const Failed = meta.story({ name: '加载失败与重试', args: { fixture: 'failed' }, parameters: { controls: { disable: true } } })

Failed.test('retries the same subtitle after a read failure', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  await waitFor(() => expect(canvas.getByRole('alert')).toHaveTextContent('字幕加载失败，请重试'))
  await userEvent.click(canvas.getByRole('button', { name: '重试' }))
  await waitFor(() => expect(canvas.getByRole('region', { name: '字幕正文' })).toHaveTextContent('The wind was just like this.'))
  await expect(canvas.queryByRole('alert')).not.toBeInTheDocument()
})

export const Empty = meta.story({ name: '空字幕', args: { fixture: 'empty' }, parameters: { controls: { disable: true } } })
