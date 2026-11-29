// @vitest-environment jsdom

import type { PlayerContext } from '../../../hooks/usePlayerProvide'
import type { Subtitle, XPlayerProps } from '../../../types'
import { useSubtitles, useSubtitleSearch } from '@115master/player-features'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, provide, ref, shallowRef } from 'vue'
import { EventMitt } from '../../../events'
import { PlayerSymbol } from '../../../hooks/usePlayerProvide'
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
  vi.unstubAllGlobals()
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
      ctx.subtitles = useSubtitles({
        playerCore: ctx.playerCore,
        sources: ctx.rootProps.sources,
        getCurrentSource: () => null,
        subtitles: ctx.rootProps.subtitles,
        subtitlesLoading: ctx.rootProps.subtitlesLoading,
        subtitlesReady: ctx.rootProps.subtitlesReady,
        getSubtitleChange: () => undefined,
        wakeControls: ctx.controls.wake,
        logger: ctx.logger,
      })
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

it('在线搜索预览未应用字幕时复制当前预览项下载地址，无地址时隐藏按钮', async () => {
  const writeText = vi.fn().mockResolvedValue(undefined)
  vi.stubGlobal('navigator', { clipboard: { writeText } })
  const playing: Subtitle = { ...subtitle('原字幕'), downloadUrl: 'https://example.com/playing.srt' }
  const withUrl: Subtitle = { ...subtitle('A'), downloadUrl: 'https://example.com/search-a.srt?token=abc' }
  const withoutUrl: Subtitle = subtitle('B')
  const { host, ctx, button, submit } = mount(async () => ({ subtitles: [withUrl, withoutUrl], failedSources: [] }))
  await ctx.subtitles.change(playing)
  await submit('movie')

  button('查看 A').click()
  await vi.waitFor(() => expect(host.textContent).toContain('A 的台词'))
  const copy = host.querySelector<HTMLButtonElement>('header button[aria-label="复制下载链接"]')
  expect(copy).not.toBeNull()
  copy!.click()
  await vi.waitFor(() => expect(writeText).toHaveBeenCalledExactlyOnceWith('https://example.com/search-a.srt?token=abc'))
  expect(ctx.subtitles.current.value?.id).toBe('原字幕')

  button('返回搜索结果').click()
  await nextTick()
  button('查看 B').click()
  await vi.waitFor(() => expect(host.textContent).toContain('B 的台词'))
  expect(host.querySelector('header button[aria-label="复制下载链接"]')).toBeNull()
})

it('在线搜索期间显示骨架屏且不渲染进度条，重复搜索时保留已有结果并追加骨架屏', async () => {
  let resolveFirst!: (value: { subtitles: Subtitle[], failedSources: string[] }) => void
  let resolveSecond!: (value: { subtitles: Subtitle[], failedSources: string[] }) => void
  const search = vi.fn<NonNullable<XPlayerProps['onSubtitleSearch']>>()
    .mockImplementationOnce(() => new Promise((resolve) => { resolveFirst = resolve }))
    .mockImplementationOnce(() => new Promise((resolve) => { resolveSecond = resolve }))
  const { host } = mount(search)

  host.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
  await nextTick()

  expect(host.querySelector('[data-ui-progress]')).toBeNull()
  expect(host.querySelector('[role="status"]')?.textContent).toContain('正在搜索…')
  expect(host.querySelectorAll('[data-ui-skeleton]')).toHaveLength(15)

  resolveFirst({ subtitles: [subtitle('A'), subtitle('B')], failedSources: [] })
  await vi.waitFor(() => expect(host.querySelectorAll('li')).toHaveLength(2))
  expect(host.querySelectorAll('[data-ui-skeleton]')).toHaveLength(0)

  host.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
  await nextTick()

  expect(host.querySelector('[data-ui-progress]')).toBeNull()
  expect(host.querySelectorAll('li')).toHaveLength(2)
  expect(host.querySelectorAll('[data-ui-skeleton]')).toHaveLength(6)

  resolveSecond({ subtitles: [subtitle('A'), subtitle('B')], failedSources: [] })
  await vi.waitFor(() => expect(host.querySelectorAll('[data-ui-skeleton]')).toHaveLength(0))
})
