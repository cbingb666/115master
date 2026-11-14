// @vitest-environment jsdom

import type { PlayerContext } from '../../../hooks/usePlayerProvide'
import type { Subtitle, XPlayerProps } from '../../../types'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, provide, ref, shallowRef } from 'vue'
import { EventMitt } from '../../../events'
import { PlayerSymbol } from '../../../hooks/usePlayerProvide'
import { useSubtitles } from '../../../hooks/useSubtitles'
import { useSubtitleSearch } from '../../../hooks/useSubtitleSearch'
import SubtitleSearch from '../SubtitleSearch'

let app: ReturnType<typeof createApp> | undefined
beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
    return this.tagName === 'LI' ? 68 : 640
  })
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(400)
  Object.defineProperty(HTMLElement.prototype, 'scrollTo', { configurable: true, value(this: HTMLElement, options: ScrollToOptions) {
    this.scrollTop = options.top ?? 0
    this.dispatchEvent(new Event('scroll'))
  } })
})
afterEach(() => {
  app?.unmount()
  document.body.replaceChildren()
  vi.restoreAllMocks()
  delete (HTMLElement.prototype as unknown as { scrollTo?: unknown }).scrollTo
})

function subtitle(id: string): Subtitle {
  return { id, label: id, format: 'srt', kind: 'subtitles', srclang: 'zh', raw: new Blob([`1\n00:00:01,000 --> 00:00:02,000\n${id} 的台词`]) }
}

function mount(search: NonNullable<XPlayerProps['onSubtitleSearch']>) {
  const host = document.createElement('div')
  document.body.append(host)
  const visible = ref(true)
  const ctx = {
    rootProps: { subtitles: ref([]), sources: ref([]), subtitlesReady: ref(true), subtitlesLoading: ref(false), subtitleSearchKeyword: 'movie', onSubtitleSearch: search },
    controls: { wake: vi.fn() },
    playerCore: shallowRef(null),
    eventMitt: new EventMitt(),
    logger: { error: vi.fn() },
  } as unknown as PlayerContext
  app = createApp({
    setup() {
      ctx.subtitles = useSubtitles(ctx)
      ctx.subtitleSearch = useSubtitleSearch(() => search, 'movie')
      provide(PlayerSymbol, ctx)
      return () => visible.value ? h(SubtitleSearch) : null
    },
  })
  app.mount(host)
  const button = (label: string) => {
    const result = [...host.querySelectorAll<HTMLButtonElement>('button')].find(button => (button.getAttribute('aria-label') || button.textContent?.trim()) === label)
    expect(result, `button ${label}`).toBeDefined()
    return result!
  }
  const submit = async (keyword: string) => {
    const input = host.querySelector('input')!
    input.value = keyword
    input.dispatchEvent(new Event('input', { bubbles: true }))
    await nextTick()
    host.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    await vi.waitFor(() => expect(host.querySelectorAll('li')).toHaveLength(2))
  }
  return { host, visible, ctx, button, submit }
}

it('损坏候选显示文字标识，仍允许用户明确启用', async () => {
  const damaged: Subtitle = {
    ...subtitle('damaged'),
    label: '损坏示例',
    raw: new Blob(['1\n00:00:01,000 --> 00:00:04,000\n虚构�对白']),
    textIntegrity: { kind: 'replacement-characters', count: 1 },
  }
  const { host, ctx, button, submit } = mount(async () => ({ subtitles: [damaged, subtitle('clean')], failedSources: [] }))
  await submit('虚构片名')
  expect(host.textContent).toContain('文字可能损坏')
  button('使用 损坏示例').click()
  await vi.waitFor(() => expect(ctx.subtitles.current.value?.id).toBe(damaged.id))
  expect(ctx.subtitles.current.value?.raw).toBe(damaged.raw)
})

it('远程 URL 候选启用并检查正文后显示损坏标识', async () => {
  const remote: Subtitle = { id: 'remote', label: '远程示例', format: 'srt', srclang: 'zh', kind: 'subtitles', url: 'https://example.com/subtitle.srt' }
  vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response('1\n00:00:01,000 --> 00:00:04,000\n虚构�对白'))
  const { host, ctx, button, submit } = mount(async () => ({ subtitles: [remote, subtitle('other')], failedSources: [] }))
  await submit('虚构片名')
  expect(host.textContent).not.toContain('文字可能损坏')
  button('使用 远程示例').click()
  await vi.waitFor(() => expect(ctx.subtitles.current.value?.textIntegrity?.kind).toBe('replacement-characters'))
  expect(host.textContent).toContain('文字可能损坏')
})

it('返回后保留搜索关键词、结果和滚动位置，并停止离开时仍在等待的搜索', async () => {
  let signal: AbortSignal | undefined
  const search = vi.fn<NonNullable<XPlayerProps['onSubtitleSearch']>>()
    .mockResolvedValueOnce({ subtitles: [subtitle('A'), subtitle('B')], failedSources: [] })
    .mockImplementationOnce((_, pendingSignal) => {
      signal = pendingSignal
      return new Promise((_, reject) => pendingSignal.addEventListener('abort', () => reject(new Error('cancelled')), { once: true }))
    })
  const { host, visible, submit } = mount(search)
  await submit('新的片名')
  const results = host.querySelector('ul')!.parentElement!
  results.scrollTop = 137
  host.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
  await nextTick()
  visible.value = false
  await nextTick()
  expect(signal?.aborted).toBe(true)
  visible.value = true
  await nextTick()
  expect(host.querySelector('input')!.value).toBe('新的片名')
  expect(host.querySelectorAll('li')).toHaveLength(2)
  expect(host.querySelector('ul')!.parentElement!.scrollTop).toBe(137)
  expect(host.textContent).toContain('搜索已停止')
  expect(search).toHaveBeenCalledTimes(2)
})

it('查看 B 时不显示 A 的启用等待或迟到失败，并能从 A 的结果行重试', async () => {
  const a = subtitle('A')
  let rejectRead!: (reason: Error) => void
  const content = await a.raw!.arrayBuffer()
  vi.spyOn(a.raw!, 'arrayBuffer')
    .mockImplementationOnce(() => new Promise((_, reject) => rejectRead = reject))
    .mockResolvedValue(content)
  const { host, ctx, button, submit } = mount(async () => ({ subtitles: [a, subtitle('B')], failedSources: [] }))
  await ctx.subtitles.change(subtitle('原字幕'))
  await submit('movie')
  button('使用 A').click()
  await nextTick()
  button('查看 B').click()
  await vi.waitFor(() => expect(host.textContent).toContain('B 的台词'))
  expect(host.textContent).not.toContain('正在启用')
  rejectRead(new Error('read failed'))
  await vi.waitFor(() => expect(ctx.subtitles.importing.value).toBe(false))
  expect(host.querySelector('[role="alert"]')).toBeNull()
  expect(host.textContent).not.toContain('重试启用')
  expect(ctx.subtitles.current.value?.id).toBe('原字幕')
  button('返回搜索结果').click()
  await nextTick()
  const row = button('使用 A').closest('li')!
  expect(row.querySelector('[role="alert"]')?.textContent).toContain('加载失败')
  const retry = button('重试使用 A')
  retry.focus()
  retry.click()
  await vi.waitFor(() => expect(ctx.subtitles.current.value?.id).toBe('A'))
  expect(row.querySelector('[role="alert"]')).toBeNull()
  expect(document.activeElement).toBe(button('使用 A'))
})
