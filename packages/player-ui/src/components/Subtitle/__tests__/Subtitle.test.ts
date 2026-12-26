// @vitest-environment jsdom

import type { PlayerContext } from '../../../hooks/usePlayerProvide'
import type { SubtitleAppearance, Subtitle as SubtitleTrack } from '../../../types'
import { afterEach, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, provide, reactive, shallowRef } from 'vue'
import { EventMitt } from '../../../events'
import { PlayerSymbol } from '../../../hooks/usePlayerProvide'
import { subtitleEncodingFixtures } from '../../../testing/subtitleEncoding'
import Subtitle from '../index'

const assFailure = vi.hoisted(() => ({ active: false, clocks: [] as HTMLVideoElement[] }))

vi.mock('assjs', () => ({
  default: class {
    private element = document.createElement('div')

    constructor(content: string, video: HTMLVideoElement, options: { container: HTMLElement }) {
      if (assFailure.active)
        throw new Error('ASS render failed')
      assFailure.clocks.push(video)
      /** jsdom 不提供 Web Animations；此替身仅验证传给 ASS 的媒体时钟。 */
      options.container.getAnimations = () => []
      this.element.textContent = content
      options.container.append(this.element)
    }

    destroy() {
      this.element.remove()
    }
  },
}))

let app: ReturnType<typeof createApp> | undefined

afterEach(() => {
  app?.unmount()
  app = undefined
  vi.unstubAllGlobals()
  assFailure.active = false
  assFailure.clocks = []
})

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

function track(text: string | Promise<string>, format = 'srt'): SubtitleTrack {
  return {
    id: typeof text === 'string' ? text : 'delayed',
    label: '字幕',
    srclang: 'zh-CN',
    kind: 'subtitles',
    format,
    raw: typeof text === 'string'
      ? new Blob([text])
      : Object.assign(new Blob(), { arrayBuffer: async () => new TextEncoder().encode(await text).buffer }),
  }
}

function srt(text: string) {
  return `1\n00:00:01,000 --> 00:00:04,000\n${text}\n`
}

async function settle() {
  await Promise.resolve()
  await nextTick()
  await Promise.resolve()
  await nextTick()
}

async function mount(initial: SubtitleTrack | null = null, pictureInPicture?: {
  mode: ReturnType<typeof shallowRef<'document' | null>>
  subtitleHost: ReturnType<typeof shallowRef<HTMLDivElement | null>>
}) {
  const host = document.createElement('div')
  const current = shallowRef<SubtitleTrack | null>(initial)
  const delay = shallowRef(0)
  const appearance = reactive<SubtitleAppearance>({ size: 100, position: 48, style: 'outline', unifiedStyle: false })
  const progressBar = { isDragging: shallowRef(false), isSeeking: shallowRef(false) }
  const core = reactive({
    currentTime: 2,
    paused: true,
    isLoading: false,
    playbackRate: 1,
    videoWidth: 640,
    videoHeight: 360,
    getRenderElement: () => null,
  })
  const logger = { error: vi.fn(), warn: vi.fn() }
  const reportRenderError = vi.fn()
  const openPreview = vi.fn()
  app = createApp({
    setup() {
      const ctx = {
        refs: { rootRef: shallowRef(host), playerElementRef: shallowRef(host) },
        subtitles: { current, delay, reportRenderError, openPreview },
        rootProps: { subtitleAppearance: appearance },
        playerCore: shallowRef(core),
        cssVar: { safeAreaBottom: shallowRef('0px') },
        progressBar,
        pictureInPicture,
        transform: { mediaFrameSize: shallowRef({ width: 0, height: 0 }) },
        eventMitt: new EventMitt(),
        logger,
      } as unknown as PlayerContext
      provide(PlayerSymbol, ctx)
      return () => h(Subtitle)
    },
  })
  app.mount(host)
  await settle()
  return { host, current, delay, core, logger, reportRenderError, appearance, openPreview, progressBar }
}

it('拖拽及松手交接期间隐藏主字幕，交接完成后恢复', async () => {
  const { host, progressBar } = await mount(track(srt('主字幕')))
  await vi.waitFor(() => expect(host.textContent).toBe('主字幕'))
  const layer = host.firstElementChild
  expect(layer).toBeInstanceOf(HTMLElement)
  if (!(layer instanceof HTMLElement))
    throw new TypeError('主字幕层未挂载')
  const content = host.textContent
  expect(content).not.toBe('')
  expect(layer.style.display).not.toBe('none')
  progressBar.isDragging.value = true
  await nextTick()
  expect(layer.style.display).toBe('none')
  progressBar.isSeeking.value = true
  progressBar.isDragging.value = false
  await nextTick()
  expect(layer.style.display).toBe('none')
  progressBar.isSeeking.value = false
  await nextTick()
  expect(layer.style.display).not.toBe('none')
  expect(host.textContent).toBe(content)
})

it.each(subtitleEncodingFixtures)('原始字节回归：播放 $file 原始 Blob 的正确台词', async ({ bytes, contentType, dialogue }) => {
  const source = new Blob([bytes], { type: contentType })
  const { host, reportRenderError } = await mount({
    id: 'encoded',
    label: 'sample.srt',
    srclang: 'zh',
    kind: 'subtitles',
    format: 'srt',
    raw: source,
  })
  await vi.waitFor(() => expect(host.textContent).toBe(dialogue))
  expect(reportRenderError).not.toHaveBeenCalled()
  expect(new Uint8Array(await source.arrayBuffer())).toEqual(bytes)
})

it.each(['srt', 'vtt'])('renders decoded %s dialogue without removing literal angle brackets', async (format) => {
  const body = '<b>A &amp; B</b><br />&lt;字幕&gt;\n2 < 3，<i>保留台词</i>'
  const source = format === 'srt' ? srt(body) : `WEBVTT\n\n00:00:01.000 --> 00:00:04.000\n${body}`
  const { host } = await mount(track(source, format))
  await vi.waitFor(() => expect(host.textContent).toBe('A & B\n<字幕>\n2 < 3，保留台词'))
  expect(host.querySelector('b, i, br')).toBeNull()
})

it('plays CR-only SRT with timing whitespace and one-digit hours', async () => {
  const { host } = await mount(track('1\r 0:00:01,000 --> 0:00:04,000 \r示例字幕\r'))
  await vi.waitFor(() => expect(host.textContent).toBe('示例字幕'))
})

it('preserves arrows and following lines in visible SRT dialogue', async () => {
  const { host } = await mount(track(srt('10:30 --> 11:00\n保留这一行')))
  await vi.waitFor(() => expect(host.textContent).toBe('10:30 --> 11:00\n保留这一行'))
})

it('does not display a VTT cue with out-of-range minutes', async () => {
  const { host, core } = await mount(track('WEBVTT\n\n00:70:00.000 --> 00:70:04.000\n无效时间', 'vtt'))
  core.currentTime = 4202
  await settle()
  expect(host.textContent).toBe('')
})

it('opens the current timeline from visible standard subtitle text without bubbling the click', async () => {
  const subtitle = track(srt('可点击字幕'))
  const { host, core, openPreview } = await mount(subtitle)
  const parentClick = vi.fn()
  host.addEventListener('click', parentClick)
  await vi.waitFor(() => expect(host.querySelector('button[aria-label="查看字幕时间轴"]')).not.toBeNull())
  host.querySelector<HTMLButtonElement>('button[aria-label="查看字幕时间轴"]')!.click()
  expect(openPreview).toHaveBeenCalledWith(subtitle)
  expect(parentClick).not.toHaveBeenCalled()
  expect(core.paused).toBe(true)
  core.currentTime = 5
  await nextTick()
  expect(host.querySelector('button[aria-label="查看字幕时间轴"]')).toBeNull()
})

it('loads an already selected SRT track when mounted and follows playback time', async () => {
  const { host, core } = await mount(track(srt('首选字幕')))
  await vi.waitFor(() => expect(host.textContent).toContain('首选字幕'))
  core.currentTime = 5
  await nextTick()
  expect(host.textContent).not.toContain('首选字幕')
})

it('keeps VTT cue text visible only during its time range', async () => {
  const { host, current, core } = await mount()
  current.value = track('WEBVTT\n\n00:00:01.000 --> 00:00:04.000\nVTT 字幕\n', 'vtt')
  await vi.waitFor(() => expect(host.textContent).toContain('VTT 字幕'))
  core.currentTime = 5
  await nextTick()
  expect(host.textContent).not.toContain('VTT 字幕')
})

it.each(['srt', 'vtt', 'ass'])('keeps %s subtitles visible after a Native seek reports one microsecond early', async (format) => {
  const text = format === 'ass'
    ? '[Events]\nFormat: Layer, Start, End, Text\nDialogue: 0,1:11:33.230,1:11:36.170,示例字幕 A\nDialogue: 0,1:11:36.170,1:11:36.171,下一句'
    : format === 'srt'
      ? '1\n01:11:33,230 --> 01:11:36,170\n示例字幕 A\n\n2\n01:11:36,170 --> 01:11:36,171\n下一句'
      : 'WEBVTT\n\n01:11:33.230 --> 01:11:36.170\n示例字幕 A\n\n01:11:36.170 --> 01:11:36.171\n下一句'
  const { host, core, delay, appearance } = await mount(track(text, format))
  appearance.unifiedStyle = true
  core.paused = false
  for (const offset of [0, 1.5, -1.5]) {
    delay.value = offset
    for (const [time, expected] of [
      [4293.229, ''],
      [4293.23, '示例字幕 A'],
      [4293.229999, '示例字幕 A'],
      [4293.5, '示例字幕 A'],
      [4296.169, '示例字幕 A'],
      [4296.169999, '下一句'],
      [4296.17, '下一句'],
      [4296.171, ''],
    ] as const) {
      core.currentTime = time + offset
      await nextTick()
      expect(host.textContent).toBe(expected)
    }
  }
})

it.each(['srt', 'vtt'])('updates %s cue timing immediately when subtitles are delayed or advanced', async (format) => {
  const text = format === 'srt' ? srt('时间调整字幕') : 'WEBVTT\n\n00:00:01.000 --> 00:00:04.000\n时间调整字幕\n'
  const { host, delay, core } = await mount(track(text, format))
  await vi.waitFor(() => expect(host.textContent).toContain('时间调整字幕'))
  delay.value = 1.5
  await nextTick()
  expect(host.textContent).not.toContain('时间调整字幕')
  expect(core.currentTime).toBe(2)
  core.currentTime = 2.5
  await nextTick()
  expect(host.textContent).toContain('时间调整字幕')
  core.currentTime = 5.5
  await nextTick()
  expect(host.textContent).not.toContain('时间调整字幕')

  core.currentTime = 0.5
  delay.value = -0.5
  await nextTick()
  expect(host.textContent).toContain('时间调整字幕')
  delay.value = 0
  await nextTick()
  expect(host.textContent).not.toContain('时间调整字幕')
  expect(core.currentTime).toBe(0.5)
})

it('updates the ASS media clock and refreshes paused dialogue when the subtitle delay changes', async () => {
  const { delay, core } = await mount(track('[Script Info]\nScriptType: v4.00+\n', 'ass'))
  await vi.waitFor(() => expect(assFailure.clocks).toHaveLength(1))
  const clock = assFailure.clocks[0]!
  const seek = vi.fn()
  clock.addEventListener('seeking', seek)
  expect(clock.currentTime).toBe(2)
  delay.value = 1.5
  await nextTick()
  expect(clock.currentTime).toBe(0.5)
  expect(seek).toHaveBeenCalledOnce()
  delay.value = -0.5
  await nextTick()
  expect(clock.currentTime).toBe(2.5)
  expect(seek).toHaveBeenCalledTimes(2)
  expect(core.currentTime).toBe(2)
  expect(core.paused).toBe(true)
  expect(assFailure.clocks).toHaveLength(1)

  app?.unmount()
  app = undefined
  delay.value = 0
  await nextTick()
  expect(seek).toHaveBeenCalledTimes(2)
})

it('clears the previous subtitle while loading another and ignores older results', async () => {
  const { host, current } = await mount()
  current.value = track(srt('已加载字幕'))
  await vi.waitFor(() => expect(host.textContent).toContain('已加载字幕'))

  const older = deferred<string>()
  current.value = track(older.promise)
  await settle()
  expect(host.textContent).not.toContain('已加载字幕')
  current.value = track(srt('最新字幕'))
  await vi.waitFor(() => expect(host.textContent).toContain('最新字幕'))
  older.resolve(srt('过期字幕'))
  await settle()
  expect(host.textContent).toContain('最新字幕')
  expect(host.textContent).not.toContain('过期字幕')
})

it('does not restore a pending subtitle after subtitles are disabled and enabled again', async () => {
  const older = deferred<string>()
  const { host, current } = await mount()
  current.value = track(older.promise)
  await settle()
  current.value = null
  await settle()
  older.resolve(srt('已关闭字幕'))
  await settle()
  current.value = track(srt('重新选择字幕'))
  await vi.waitFor(() => expect(host.textContent).toContain('重新选择字幕'))
  expect(host.textContent).not.toContain('已关闭字幕')
})

it('clears previous text when selecting an unsupported format', async () => {
  const { host, current } = await mount()
  current.value = track(srt('原字幕'))
  await vi.waitFor(() => expect(host.textContent).toContain('原字幕'))
  current.value = track('unsupported subtitle', 'unknown')
  await settle()
  expect(host.textContent).not.toContain('原字幕')
})

it('uses the declared charset when loading URL subtitles', async () => {
  const bytes = new Uint8Array([
    ...new TextEncoder().encode('1\n00:00:01,000 --> 00:00:04,000\n'),
    0xA4,
    0xA4,
    0xA4,
    0xE5,
  ])
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(bytes, {
    headers: { 'content-type': 'text/plain; charset=big5' },
  })))
  const { host, logger } = await mount({ ...track(''), raw: undefined, url: 'https://example.com/big5.srt' })

  await vi.waitFor(() => expect(host.textContent).toContain('中文'))
  expect(logger.error).not.toHaveBeenCalled()
})

it('reports failed URL loads and removes the previous subtitle', async () => {
  const fetch = vi.fn().mockRejectedValue(new Error('network unavailable'))
  vi.stubGlobal('fetch', fetch)
  const { host, current, logger } = await mount()
  current.value = track(srt('原字幕'))
  await vi.waitFor(() => expect(host.textContent).toContain('原字幕'))
  current.value = { ...track(''), raw: undefined, url: 'https://example.com/subtitle.srt' }
  await vi.waitFor(() => expect(logger.error).toHaveBeenCalled())
  expect(host.textContent).not.toContain('原字幕')
})

it('rejects unsuccessful HTTP responses without displaying their body as subtitles', async () => {
  const response = {
    ok: false,
    status: 404,
    arrayBuffer: vi.fn().mockResolvedValue(new TextEncoder().encode(srt('错误响应字幕')).buffer),
  }
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response))
  const { host, current, logger } = await mount()
  current.value = { ...track(''), raw: undefined, url: 'https://example.com/missing.srt' }
  await vi.waitFor(() => expect(logger.error).toHaveBeenCalled())
  expect(host.textContent).not.toContain('错误响应字幕')
  expect(response.arrayBuffer).not.toHaveBeenCalled()
})

it.each(['disable', 'unmount'] as const)('cancels a URL request on %s and ignores its late response', async (action) => {
  const response = deferred<Response>()
  const fetch = vi.fn((_url: string, _options?: RequestInit) => response.promise)
  vi.stubGlobal('fetch', fetch)
  const { host, current, logger } = await mount()
  current.value = { ...track(''), raw: undefined, url: 'https://example.com/delayed.srt' }
  await settle()
  const signal = fetch.mock.calls[0]?.[1]?.signal
  expect(signal).toBeDefined()
  if (action === 'disable') {
    current.value = null
  }
  else {
    app?.unmount()
    app = undefined
  }
  await settle()
  expect(signal?.aborted).toBe(true)
  response.resolve(new Response(new TextEncoder().encode(srt('过期网络字幕'))))
  await settle()
  expect(host.textContent).not.toContain('过期网络字幕')
  expect(logger.error).not.toHaveBeenCalled()
})

it('reports ASS rendering failure to subtitle selection without failing the video', async () => {
  assFailure.active = true
  const subtitle = track('[Script Info]\nScriptType: v4.00+\n', 'ass')
  const { reportRenderError, core } = await mount(subtitle)
  await vi.waitFor(() => expect(reportRenderError).toHaveBeenCalledWith(subtitle.id, expect.any(Error)))
  expect(core.currentTime).toBe(2)
})

it('reports unsupported formats and URL failures to subtitle selection', async () => {
  const { current, reportRenderError } = await mount()
  const unsupported = track('unsupported', 'unknown')
  current.value = unsupported
  await vi.waitFor(() => expect(reportRenderError).toHaveBeenCalledWith(unsupported.id, expect.any(Error)))
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')))
  current.value = { ...track('remote'), raw: undefined, url: 'https://example.com/missing.srt' }
  await vi.waitFor(() => expect(reportRenderError).toHaveBeenCalledWith('remote', expect.any(Error)))
})

it.each(['ass', 'ssa'])('switches %s between original and unified styles without changing playback or raw source', async (format) => {
  const text = `[Script Info]\nScriptType: ${format === 'ssa' ? 'v4.00' : 'v4.00+'}\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: 0,0:00:01.00,0:00:04.00,Default,,0,0,0,,{\\b1}第一句\nDialogue: 1,0:00:01.00,0:00:04.00,Default,,0,0,0,,第一句\nDialogue: 0,0:00:01.00,0:00:03.00,Default,,0,0,0,,<另一句>\nDialogue: 0,0:00:01.00,0:00:04.00,Default,,0,0,0,,{\\p1}m 0 0 l 10 10`
  const { host, appearance, current, core, delay } = await mount(track(text, format))
  await vi.waitFor(() => expect(host.textContent).toContain('[Events]'))
  expect(host.querySelector('button[aria-label="查看字幕时间轴"]')).toBeNull()
  appearance.unifiedStyle = true
  await nextTick()
  expect(host.textContent).toBe('第一句\n<另一句>')
  expect(host.querySelector('button[aria-label="查看字幕时间轴"]')).not.toBeNull()
  expect(host.querySelector('video')).toBeNull()
  expect(core.currentTime).toBe(2)
  expect(core.paused).toBe(true)
  delay.value = 1.5
  await nextTick()
  expect(host.textContent).toBe('')
  appearance.unifiedStyle = false
  await nextTick()
  expect(host.textContent).toContain('[Events]')
  expect(assFailure.clocks[assFailure.clocks.length - 1]?.currentTime).toBe(0.5)
  expect(await current.value?.raw?.text()).toBe(text)
})

it('retains authored ASS positions and motion alongside unified bilingual dialogue', async () => {
  const text = [
    '[Script Info]',
    'ScriptType: v4.00+',
    'PlayResX: 640',
    'PlayResY: 360',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
    'Dialogue: 0,0:00:01.00,0:00:04.00,Default,,0,0,0,,台词\\NDialogue',
    'Dialogue: 1,0:00:01.00,0:00:04.00,Default,,0,0,0,,{\\move(700,64,-60,64)}滚动弹幕',
    'Dialogue: 1,0:00:01.00,0:00:04.00,Default,,0,0,0,,{\\an8\\pos(320,64)}固定弹幕',
  ].join('\n')
  const { host, appearance } = await mount(track(text, 'ass'))
  appearance.unifiedStyle = true

  const unified = () => host.querySelector('button[aria-label="查看字幕时间轴"]')
  await vi.waitFor(() => expect(unified()?.textContent).toBe('台词\nDialogue'))
  await vi.waitFor(() => expect(host.textContent).toContain('{\\move(700,64,-60,64)}滚动弹幕'))
  expect(host.textContent).toContain('{\\an8\\pos(320,64)}固定弹幕')
  expect(host.textContent).not.toContain('台词\\NDialogue')

  appearance.unifiedStyle = false
  await nextTick()
  expect(unified()).toBeNull()
  expect(host.textContent).toContain('台词\\NDialogue')
  expect(host.textContent).toContain('{\\move(700,64,-60,64)}滚动弹幕')
})

it.each(['srt', 'vtt'])('applies custom appearance to %s only while unified styling is enabled', async (format) => {
  const text = format === 'srt' ? srt('统一样式测试') : 'WEBVTT\n\n00:00:01.000 --> 00:00:04.000\n统一样式测试'
  const { host, appearance } = await mount(track(text, format))
  appearance.textColor = '#ffda44'
  appearance.position = 68
  await vi.waitFor(() => expect(host.textContent).toBe('统一样式测试'))
  const rendered = () => host.querySelector('span')!
  const position = () => host.querySelector('button')!
  expect(rendered().style.color).toBe('rgb(255, 255, 255)')
  expect(position().style.bottom).toBe('48px')
  appearance.unifiedStyle = true
  await nextTick()
  expect(rendered().style.color).toBe('rgb(255, 218, 68)')
  expect(position().style.bottom).toBe('68px')
  appearance.unifiedStyle = false
  await nextTick()
  expect(rendered().style.color).toBe('rgb(255, 255, 255)')
  expect(position().style.bottom).toBe('48px')
  expect(appearance.textColor).toBe('#ffda44')
})

it('renders background and outline independently on the playing subtitle', async () => {
  const { host, appearance } = await mount(track(srt('组合样式')))
  appearance.unifiedStyle = true
  appearance.backgroundEnabled = true
  appearance.outlineEnabled = true
  appearance.outlineStyle = 'classic'
  await vi.waitFor(() => expect(host.textContent).toBe('组合样式'))
  const text = () => host.querySelector<HTMLElement>('button span')!
  expect(text().style.backgroundColor).toBe('rgba(0, 0, 0, 0.5)')
  expect(text().style.webkitTextStroke).toBe('0.09em #000')
  appearance.outlineEnabled = false
  await nextTick()
  expect(text().style.backgroundColor).toBe('rgba(0, 0, 0, 0.5)')
  expect(text().style.webkitTextStroke).toBe('')
  appearance.backgroundEnabled = false
  await nextTick()
  expect(text().style.backgroundColor).toBe('transparent')
  appearance.outlineEnabled = true
  await nextTick()
  expect(text().style.webkitTextStroke).toBe('0.09em #000')
})

it.each(['srt', 'ass'])('迁移 %s 纯文本字幕且只下载一次', async (format) => {
  const iframe = document.createElement('iframe')
  document.body.append(iframe)
  try {
    const pipDoc = iframe.contentDocument!
    const subtitleHost = pipDoc.createElement('div')
    pipDoc.body.append(subtitleHost)
    const pictureInPicture = {
      mode: shallowRef<'document' | null>(null),
      subtitleHost: shallowRef<HTMLDivElement | null>(null),
    }
    const content = format === 'ass'
      ? '[Events]\nFormat: Layer, Start, End, Text\nDialogue: 0,0:00:01.00,0:00:04.00,{\\b1}小窗字幕'
      : srt('小窗字幕')
    const fetchSubtitle = vi.fn(async () => new Response(content))
    vi.stubGlobal('fetch', fetchSubtitle)
    const { host, core } = await mount({ ...track(content, format), raw: undefined, url: '/video/subtitle' }, pictureInPicture)
    await vi.waitFor(() => expect(host.textContent).toContain('小窗字幕'))
    const clocksBefore = assFailure.clocks.length

    pictureInPicture.subtitleHost.value = subtitleHost
    pictureInPicture.mode.value = 'document'
    await nextTick()
    expect(host.textContent).toBe('')
    expect(subtitleHost.textContent).toBe('小窗字幕')
    expect(subtitleHost.querySelector('button')).toBeNull()
    expect(subtitleHost.firstElementChild?.getAttribute('style')).toContain('12px')
    expect(subtitleHost.firstElementChild?.getAttribute('style')).toContain('--x-player-pip-controls-offset')
    expect(assFailure.clocks).toHaveLength(clocksBefore)

    core.currentTime = 5
    await nextTick()
    expect(subtitleHost.textContent).toBe('')
    core.currentTime = 2
    pictureInPicture.mode.value = null
    await nextTick()
    expect(host.textContent).toContain('小窗字幕')
    expect(subtitleHost.textContent).toBe('')
    expect(fetchSubtitle).toHaveBeenCalledOnce()
  }
  finally {
    iframe.remove()
  }
})
