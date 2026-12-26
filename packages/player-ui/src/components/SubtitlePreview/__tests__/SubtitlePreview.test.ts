// @vitest-environment jsdom

import { createToastService, setMotionPreference, ToastHost } from '@115master/ui'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, ref } from 'vue'
import { subtitleEncodingFixtures } from '../../../testing/subtitleEncoding'
import SubtitlePreview from '../SubtitlePreview'

let app: ReturnType<typeof createApp> | undefined
beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
    return this.getAttribute('aria-label') === '字幕正文' ? 640 : 72
  })
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(400)
  Object.defineProperty(HTMLElement.prototype, 'scrollTo', { configurable: true, value(this: HTMLElement, options: ScrollToOptions) {
    this.scrollTop = options.top ?? 0
    this.dispatchEvent(new Event('scroll'))
  } })
})
afterEach(() => {
  app?.unmount()
  setMotionPreference('system')
  document.body.replaceChildren()
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  delete (HTMLElement.prototype as unknown as { scrollTo?: unknown }).scrollTo
})

it.each(subtitleEncodingFixtures)('原始字节回归：预览 $file 台词后下载原始字幕', async ({ bytes, contentType, dialogue }) => {
  const source = new Blob([bytes], { type: contentType })
  const createObjectURL = vi.fn((_: Blob) => 'blob:original-subtitle')
  vi.stubGlobal('URL', class extends URL {
    static createObjectURL = createObjectURL
    static revokeObjectURL = vi.fn()
  })
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
  const host = document.createElement('div')
  document.body.append(host)
  app = createApp({
    render: () => h(SubtitlePreview, {
      items: [{ id: 'original', label: 'sample.srt', format: 'srt' }],
      previewId: 'original',
      load: async () => source,
    }),
  })
  app.mount(host)
  await vi.waitFor(() => expect(host.textContent).toContain(dialogue))
  const download = [...host.querySelectorAll('button')].find(button => button.textContent?.trim() === '下载')!
  expect(download.disabled).toBe(false)
  vi.useFakeTimers()
  download.click()
  expect(createObjectURL).toHaveBeenCalledOnce()
  const downloaded = createObjectURL.mock.calls[0]![0]
  expect(new Uint8Array(await downloaded.arrayBuffer())).toEqual(bytes)
  expect(downloaded.type).toBe(contentType)
  await vi.runAllTimersAsync()
})

it.each([true, false])('时间轴过滤 ASS 弹幕并保留原文和下载，混合轨道 %s', async (mixed) => {
  const text = [
    '[Script Info]',
    'PlayResX: 640',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
    'Dialogue: 3,0:00:01.00,0:00:05.00,AcplayDefault,,0,0,0,,{\\move(720,64,-80,64)}滚动消息',
    'Dialogue: 3,0:00:01.00,0:00:05.00,AcplayDefault,,0,0,0,,{\\a6\\pos(320,1)}固定消息',
    ...(mixed
      ? [
          'Dialogue: 0,0:00:01.00,0:00:04.00,Default,,0,0,0,,双语对白\\NSecond line',
          'Dialogue: 0,0:00:01.50,0:00:03.00,Default,,0,0,0,,{\\pos(320,250)}定位对白',
          'Dialogue: 0,0:00:01.50,0:00:03.00,Default,,0,0,0,,{\\move(320,220,320,260)}移动对白',
        ]
      : []),
  ].join('\n')
  const source = new Blob([text])
  const host = document.createElement('div')
  document.body.append(host)
  const seek = vi.fn()
  app = createApp({
    render: () => h(SubtitlePreview, {
      items: [{ id: 'test', label: '示例.ass', format: 'ass' }],
      previewId: 'test',
      currentId: 'test',
      currentTime: 2,
      canSeek: true,
      onSeek: seek,
      load: async () => source,
    }),
  })
  app.mount(host)
  await vi.waitFor(() => expect(host.textContent).toContain(mixed ? '定位对白' : '此字幕只有弹幕'))
  expect(host.textContent).not.toContain('滚动消息')
  expect(host.textContent).not.toContain('固定消息')
  const search = host.querySelector<HTMLButtonElement>('button[aria-label="搜索台词"]')
  const active = [...host.querySelectorAll('li[aria-current="time"]')]
  if (mixed) {
    expect(active).toHaveLength(3)
    expect(active[0].textContent).toContain('双语对白\nSecond line')
    expect(active[2].textContent).toContain('移动对白')
    active[1].querySelector('button')!.click()
    expect(seek).toHaveBeenCalledWith(1.5)
    search!.click()
    await nextTick()
    const input = host.querySelector<HTMLInputElement>('input[aria-label="搜索台词"]')!
    input.value = '消息'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    await nextTick()
    expect(host.querySelector('[aria-label="搜索匹配数"]')?.textContent?.trim()).toBe('0 / 0')
  }
  else {
    expect(search).toBeNull()
    expect(active).toHaveLength(0)
  }
  const button = (text: string) => [...host.querySelectorAll('button')].find(button => button.textContent?.trim() === text)!
  expect(button('下载').disabled).toBe(false)
  button('显示原文').click()
  await nextTick()
  expect(host.querySelector('pre')?.textContent).toBe(text)
})

it('高亮播放时间内的台词，包含起点、排除终点，并支持重叠、空白和未提供进度', async () => {
  const currentTime = ref<number>()
  const host = document.createElement('div')
  document.body.append(host)
  const items = [{ id: 'test', label: '字幕.srt', format: 'srt' }]
  const load = async () => new Blob(['1\n00:00:01,000 --> 00:00:03,000\n第一句\n\n2\n00:00:02,000 --> 00:00:04,000\n第二句'])
  app = createApp({
    render: () => h(SubtitlePreview, {
      items,
      previewId: 'test',
      currentId: 'test',
      currentTime: currentTime.value,
      load,
    }),
  })
  app.mount(host)
  await vi.waitFor(() => expect(host.querySelectorAll('li')).toHaveLength(2))
  const highlighted = () => Array.from(host.querySelectorAll('[aria-current="time"]'), cue => cue.textContent?.trim())
  expect(highlighted()).toEqual([])
  for (const [time, expected] of [
    [0.999, []],
    [1, ['第一句']],
    [2, ['第一句', '第二句']],
    [3, ['第二句']],
    [4, []],
    [1.5, ['第一句']],
    [undefined, []],
  ] as const) {
    currentTime.value = time
    await nextTick()
    const active = highlighted()
    expect(active).toHaveLength(expected.length)
    expected.forEach((text, index) => expect(active[index]).toContain(text))
  }
})

it('原生跳转回报提前一微秒时保持高亮，且间隔进度与台词边界一致', async () => {
  const currentTime = ref(4293.23)
  const items = [{ id: 'test', label: '字幕.srt', format: 'srt' }]
  const load = async () => new Blob(['1\n01:11:30,000 --> 01:11:31,000\n上一句\n\n2\n01:11:33,230 --> 01:11:36,170\n示例字幕 A\n\n3\n01:11:36,170 --> 01:11:36,171\n下一句'])
  const host = document.createElement('div')
  document.body.append(host)
  app = createApp({
    render: () => h(SubtitlePreview, {
      items,
      previewId: 'test',
      currentId: 'test',
      currentTime: currentTime.value,
      load,
    }),
  })
  app.mount(host)
  await vi.waitFor(() => expect(host.querySelectorAll('li')).toHaveLength(3))
  for (const [time, expected, gap] of [
    [4293.23, '示例字幕 A', false],
    [4293.229999, '示例字幕 A', false],
    [4293.229, undefined, true],
    [4296.169, '示例字幕 A', false],
    [4296.169999, '下一句', false],
    [4296.17, '下一句', false],
    [4296.171, undefined, false],
  ] as const) {
    currentTime.value = time
    await nextTick()
    const active = host.querySelectorAll('li[aria-current="time"]')
    expect(active, `播放时间 ${time}，正文 ${host.textContent}`).toHaveLength(expected ? 1 : 0)
    if (expected)
      expect(active[0].textContent).toContain(expected)
    const gapIndicator = host.querySelector('[role="img"][aria-current="time"]')
    expect(!!gapIndicator).toBe(gap)
    expect(host.querySelector('progress')).toBeNull()
    if (gap)
      expect(gapIndicator?.closest('li')?.textContent).toContain('上一句')
  }
})

it('台词间隔显示播放位置，跨越重叠台词、前后跳转及关闭字幕时同步更新', async () => {
  const currentTime = ref<number | undefined>(4)
  const currentId = ref<string | null>('test')
  const items = [{ id: 'test', label: '字幕.srt', format: 'srt' }]
  const load = async () => new Blob(['1\n00:00:01,000 --> 00:00:04,000\n第一句\n\n2\n00:00:02,000 --> 00:00:03,000\n重叠台词\n\n3\n00:00:10,000 --> 00:00:11,000\n较后的台词\n\n4\n00:00:06,000 --> 00:00:08,000\n下一句'])
  const host = document.createElement('div')
  document.body.append(host)
  app = createApp({
    render: () => h(SubtitlePreview, {
      items,
      previewId: 'test',
      currentId: currentId.value,
      currentTime: currentTime.value,
      load,
    }),
  })
  app.mount(host)
  await vi.waitFor(() => expect(host.querySelectorAll('li')).toHaveLength(4))
  const position = () => host.querySelector<HTMLElement>('[role="img"][aria-current="time"]')
  const gapRow = () => position()?.closest<HTMLLIElement>('li')
  const gapRemaining = () => Number(gapRow()?.style.getPropertyValue('--subtitle-gap-remaining'))
  expect(position()?.getAttribute('aria-label')).toBe('播放位置，等待下一句')
  expect(host.querySelector('progress')).toBeNull()
  expect(gapRow()?.textContent).toContain('第一句')
  expect(gapRemaining()).toBeCloseTo(1, 6)

  for (const time of [6, 3.5, 2, 0, 11, undefined]) {
    currentTime.value = time
    await nextTick()
    expect(position()).toBeNull()
    expect(host.querySelector('li')?.style.getPropertyValue('--subtitle-gap-remaining')).toBe('')
  }
  currentTime.value = 5
  await nextTick()
  expect(position()?.getAttribute('aria-label')).toBe('播放位置，等待下一句')
  expect(gapRow()?.textContent).toContain('第一句')
  expect(gapRemaining()).toBeCloseTo(0.5, 6)
  currentTime.value = 5.5
  await nextTick()
  expect(gapRemaining()).toBeCloseTo(0.25, 6)
  currentId.value = null
  await nextTick()
  expect(position()).toBeNull()
  expect(host.querySelector('li')?.style.getPropertyValue('--subtitle-gap-remaining')).toBe('')
  currentId.value = 'other'
  await nextTick()
  expect(position()).toBeNull()
  expect(host.querySelector('li')?.style.getPropertyValue('--subtitle-gap-remaining')).toBe('')
})

it('仅在预览的字幕使用中时自动高亮，启用、切换和关闭后立即更新', async () => {
  const currentId = ref<string | null>('zh')
  const previewId = ref('en')
  const items = [{ id: 'zh', label: '简体中文', format: 'srt' }, { id: 'en', label: 'English', format: 'srt' }]
  const load = async () => new Blob(['1\n00:00:01,000 --> 00:00:03,000\n当前台词'])
  const host = document.createElement('div')
  document.body.append(host)
  app = createApp({
    render: () => h(SubtitlePreview, {
      items,
      previewId: previewId.value,
      currentId: currentId.value,
      currentTime: 1,
      canApply: true,
      load,
    }),
  })
  app.mount(host)
  await vi.waitFor(() => expect(host.querySelector('li')).not.toBeNull())
  expect(host.querySelector('[aria-current="time"]')).toBeNull()

  currentId.value = 'en'
  await nextTick()
  expect(host.querySelector('[aria-current="time"]')?.textContent).toContain('当前台词')

  currentId.value = null
  await nextTick()
  expect(host.querySelector('[aria-current="time"]')).toBeNull()

  currentId.value = 'zh'
  previewId.value = 'zh'
  await vi.waitFor(() => expect(host.querySelector('[aria-current="time"]')?.textContent).toContain('当前台词'))

  previewId.value = 'en'
  await nextTick()
  await vi.waitFor(() => expect(host.querySelector('li')).not.toBeNull())
  expect(host.querySelector('[aria-current="time"]')).toBeNull()
})

it('仅在时间轴有当前台词或间隔位置时显示定位当前', async () => {
  const currentTime = ref<number>()
  const currentId = ref<string | null>('test')
  const items = [{ id: 'test', label: '字幕.srt', format: 'srt' }]
  const load = async () => new Blob(['1\n00:00:01,000 --> 00:00:03,000\n第一句\n\n2\n00:00:05,000 --> 00:00:07,000\n第二句'])
  const host = document.createElement('div')
  document.body.append(host)
  app = createApp({
    render: () => h(SubtitlePreview, {
      items,
      previewId: 'test',
      currentId: currentId.value,
      currentTime: currentTime.value,
      load,
    }),
  })
  app.mount(host)
  const locate = () => [...host.querySelectorAll('button')].find(button => button.textContent?.trim() === '定位当前')
  expect(locate()).toBeUndefined()
  await vi.waitFor(() => expect(host.querySelectorAll('li')).toHaveLength(2))
  for (const [time, available] of [[undefined, false], [0, false], [1, true], [3, true], [5, true], [7, false]] as const) {
    currentTime.value = time
    await nextTick()
    expect(!!locate()).toBe(available)
  }
  currentTime.value = 2
  await nextTick()
  const toggle = () => [...host.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent?.trim().startsWith('显示'))!
  toggle().click()
  await nextTick()
  expect(locate()).toBeUndefined()
  toggle().click()
  await nextTick()
  expect(locate()).toBeDefined()
  for (const id of [null, 'other']) {
    currentId.value = id
    await nextTick()
    expect(locate()).toBeUndefined()
  }
})

it('仅点击台词播放按钮请求播放，操作名称说明是否会启用字幕', async () => {
  const currentId = ref('zh')
  const canSeek = ref(true)
  const seekDisabled = ref(false)
  const seek = vi.fn()
  const close = vi.fn()
  const host = document.createElement('div')
  document.body.append(host)
  const items = [{ id: 'zh', label: '简体中文', format: 'srt' }, { id: 'en', label: 'English', format: 'srt' }]
  const load = async () => new Blob(['1\n00:00:01,000 --> 00:00:03,000\nHello\n\n2\n00:00:04,000 --> 00:00:06,000\nWorld'])
  app = createApp({
    render: () => h(SubtitlePreview, {
      items,
      previewId: 'en',
      currentId: currentId.value,
      canApply: true,
      canSeek: canSeek.value,
      seekDisabled: seekDisabled.value,
      load,
      onSeek: seek,
      onApply: (id: string) => currentId.value = id,
      onClose: close,
    }),
  })
  app.mount(host)
  await vi.waitFor(() => expect(host.querySelectorAll('li')).toHaveLength(2))
  const line = [...host.querySelectorAll<HTMLElement>('li *')].find(element => element.textContent === 'Hello')!
  expect(line).toBeDefined()
  line.click()
  expect(seek).not.toHaveBeenCalled()
  expect(currentId.value).toBe('zh')

  const playButton = host.querySelector<HTMLButtonElement>('li button')!
  expect(playButton.textContent?.trim()).toBe('')
  expect(playButton.querySelector('svg')).not.toBeNull()
  expect(playButton.getAttribute('aria-label')).toBe('从 00:00:01.000 开始，使用此字幕')
  expect(playButton.title).toBe('从 00:00:01.000 开始，使用此字幕')
  playButton.focus()
  expect(document.activeElement).toBe(playButton)
  playButton.click()
  expect(seek).toHaveBeenCalledExactlyOnceWith(1)
  expect(currentId.value).toBe('zh')
  expect(host.querySelector('h3')?.textContent?.trim()).toBe('English')
  const apply = [...host.querySelectorAll('button')].find(button => button.textContent?.trim() === '使用此字幕')!
  apply.click()
  await nextTick()
  expect(currentId.value).toBe('en')
  expect(host.querySelector('h3')?.textContent?.trim()).toBe('English')
  expect(playButton.textContent?.trim()).toBe('')
  expect(playButton.getAttribute('aria-label')).toBe('从 00:00:01.000 播放')
  expect(playButton.title).toBe('从 00:00:01.000 播放')

  seekDisabled.value = true
  await nextTick()
  expect(playButton.getAttribute('aria-disabled')).toBe('true')
  playButton.click()
  expect(seek).toHaveBeenCalledOnce()
  seekDisabled.value = false
  await nextTick()

  canSeek.value = false
  await nextTick()
  expect(host.querySelector('li button')).toBeNull()
  canSeek.value = true
  await nextTick()

  const rawTab = [...host.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent?.trim() === '显示原文')!
  rawTab.click()
  await nextTick()
  expect(host.querySelector('aside')).not.toBeNull()
  expect(close).not.toHaveBeenCalled()
})

it('台词面板打开时聚焦关闭按钮，并可返回字幕列表或关闭', async () => {
  const back = vi.fn()
  const close = vi.fn()
  const host = document.createElement('div')
  document.body.append(host)
  app = createApp({
    render: () => h(SubtitlePreview, {
      items: [{ id: 'zh', label: '简体中文', format: 'srt' }],
      previewId: 'zh',
      canReturn: true,
      canApply: true,
      load: async () => new Blob(['1\n00:00:01,000 --> 00:00:03,000\n你好']),
      onBack: back,
      onClose: close,
    }),
  })
  app.mount(host)
  await nextTick()
  const returnButton = host.querySelector<HTMLButtonElement>('button[aria-label="返回"]')
  const closeButton = host.querySelector<HTMLButtonElement>('button[aria-label="关闭字幕内容面板"]')!
  expect(returnButton).not.toBeNull()
  expect(document.activeElement).toBe(closeButton)
  returnButton!.click()
  expect(back).toHaveBeenCalledOnce()
  expect(close).not.toHaveBeenCalled()
  closeButton.click()
  expect(close).toHaveBeenCalledOnce()
  expect(back).toHaveBeenCalledOnce()
})

it('启用期间和使用中保留按钮焦点并阻止重复使用，失败后可原地重试', async () => {
  const applyPending = ref(false)
  const applyError = ref<string | null>(null)
  const currentId = ref('zh')
  const apply = vi.fn()
  const host = document.createElement('div')
  document.body.append(host)
  const items = [{ id: 'zh', label: '简体中文', format: 'srt' }, { id: 'en', label: 'English', format: 'srt' }]
  const load = async () => new Blob(['1\n00:00:01,000 --> 00:00:03,000\nHello'])
  app = createApp({
    render: () => h(SubtitlePreview, {
      items,
      previewId: 'en',
      currentId: currentId.value,
      canApply: true,
      applyPending: applyPending.value,
      applyError: applyError.value,
      load,
      onApply: (id: string) => {
        apply(id)
        applyPending.value = true
      },
    }),
  })
  app.mount(host)
  await vi.waitFor(() => expect(host.querySelector('li')).not.toBeNull())
  const action = [...host.querySelectorAll('button')].find(button => button.textContent?.trim() === '使用此字幕')!
  action.focus()
  action.click()
  await nextTick()
  expect(apply).toHaveBeenCalledExactlyOnceWith('en')
  expect(action.textContent?.trim()).toBe('正在启用…')
  expect(action.disabled).toBe(false)
  expect(action.getAttribute('aria-disabled')).toBe('true')
  expect(action.getAttribute('aria-busy')).toBe('true')
  expect(document.activeElement).toBe(action)
  expect(host.querySelector('h3')?.textContent?.trim()).toBe('English')
  action.click()
  expect(apply).toHaveBeenCalledOnce()

  applyPending.value = false
  applyError.value = '字幕加载失败，请重试'
  await nextTick()
  expect(host.querySelector('[role="alert"]')?.textContent).toContain('字幕加载失败，请重试')
  expect(action.textContent?.trim()).toBe('重试启用')
  expect(action.disabled).toBe(false)
  expect(action.getAttribute('aria-disabled')).toBe('false')
  expect(action.getAttribute('aria-busy')).toBe('false')
  expect(document.activeElement).toBe(action)
  action.click()
  await nextTick()
  expect(apply).toHaveBeenCalledTimes(2)
  expect(apply).toHaveBeenLastCalledWith('en')

  applyPending.value = false
  applyError.value = null
  currentId.value = 'en'
  await nextTick()
  expect(action.textContent?.trim()).toBe('使用中')
  expect(action.disabled).toBe(false)
  expect(action.getAttribute('aria-disabled')).toBe('true')
  expect(action.getAttribute('aria-busy')).toBe('false')
  expect(document.activeElement).toBe(action)
  action.click()
  expect(apply).toHaveBeenCalledTimes(2)
})

it.each([
  ['自动匹配中文字幕', 'srt', '自动匹配中文字幕.srt'],
  ['我的字幕.srt', 'srt', '我的字幕.srt'],
  ['English.VTT', 'vtt', 'English.VTT'],
  ['双语字幕.Ass', 'ass', '双语字幕.Ass'],
])('从台词页下载 %s 时使用正确文件名并在下载后释放文件地址', async (label, format, filename) => {
  const createObjectURL = vi.fn((_: Blob) => 'blob:subtitle-download')
  const revokeObjectURL = vi.fn()
  vi.stubGlobal('URL', class extends URL {
    static createObjectURL = createObjectURL
    static revokeObjectURL = revokeObjectURL
  })
  const downloads: { filename: string, href: string }[] = []
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    downloads.push({ filename: this.download, href: this.href })
  })
  const content = '1\n00:00:01,000 --> 00:00:03,000\n下载的字幕正文'
  const source = new Blob([content])
  const host = document.createElement('div')
  document.body.append(host)
  app = createApp({
    render: () => h(SubtitlePreview, {
      items: [{ id: 'download', label, format }],
      previewId: 'download',
      load: async () => source,
    }),
  })
  app.mount(host)
  const download = [...host.querySelectorAll('button')].find(button => button.textContent?.trim() === '下载')!
  expect(download).toBeDefined()
  await vi.waitFor(() => expect(download.disabled).toBe(false))

  vi.useFakeTimers()
  download.click()

  expect(downloads).toEqual([{ filename, href: 'blob:subtitle-download' }])
  expect(createObjectURL).toHaveBeenCalledOnce()
  const downloadedBlob = createObjectURL.mock.calls[0]![0]
  expect(downloadedBlob.type).toBe(source.type)
  expect(await downloadedBlob.text()).toBe(content)
  expect(document.querySelector('a[download]')).toBeNull()
  expect(revokeObjectURL).not.toHaveBeenCalled()
  await vi.runAllTimersAsync()
  expect(revokeObjectURL).toHaveBeenCalledExactlyOnceWith('blob:subtitle-download')
})

it('字幕内容头部的复制图标跟随当前预览字幕', async () => {
  const writeText = vi.fn().mockResolvedValue(undefined)
  vi.stubGlobal('navigator', { clipboard: { writeText } })
  const previewId = ref('track-b')
  const currentId = ref<string | null>('track-a')
  const items = [
    { id: 'track-a', label: 'A.srt', format: 'srt', downloadUrl: 'https://example.com/a.srt?token=1' },
    { id: 'track-b', label: 'B.srt', format: 'srt', downloadUrl: 'http://example.com/b.srt?token=2&lang=zh' },
    { id: 'track-no-url', label: 'Local.srt', format: 'srt' },
  ]
  const host = document.createElement('div')
  document.body.append(host)
  const toastService = createToastService()
  app = createApp({
    render: () => h(ToastHost, { service: toastService }, () => h(SubtitlePreview, {
      items,
      previewId: previewId.value,
      currentId: currentId.value,
      canApply: true,
      canReturn: true,
      load: async () => new Blob(['1\n00:00:01,000 --> 00:00:02,000\n台词']),
    }, {
      actions: () => h('button', { 'type': 'button', 'aria-label': '设置', 'title': '设置' }),
    })),
  })
  app.mount(host)
  await nextTick()

  const header = host.querySelector('header')!
  const copyButton = () => header.querySelector<HTMLButtonElement>('button[aria-label="复制下载链接"]')
  expect(copyButton()).not.toBeNull()
  expect(copyButton()!.title).toBe('复制下载链接')
  expect(copyButton()!.textContent?.trim()).toBe('')
  expect(header.querySelector('button[aria-label="设置"]')).not.toBeNull()

  copyButton()!.click()
  await vi.waitFor(() => expect(writeText).toHaveBeenCalledExactlyOnceWith('http://example.com/b.srt?token=2&lang=zh'))
  await vi.waitFor(() => expect(host.textContent).toContain('已复制下载链接'))

  previewId.value = 'track-a'
  await nextTick()
  copyButton()!.click()
  await vi.waitFor(() => expect(writeText).toHaveBeenLastCalledWith('https://example.com/a.srt?token=1'))

  previewId.value = 'track-no-url'
  await nextTick()
  expect(copyButton()).toBeNull()
})

it('复制下载链接失败时提示错误且不破坏预览面板', async () => {
  vi.stubGlobal('navigator', { clipboard: { writeText: vi.fn().mockRejectedValue(new Error('denied')) } })
  const host = document.createElement('div')
  document.body.append(host)
  const toastService = createToastService()
  app = createApp({
    render: () => h(ToastHost, { service: toastService }, () => h(SubtitlePreview, {
      items: [{ id: 'a', label: '示例字幕.srt', format: 'srt', downloadUrl: 'https://example.com/sub.srt?k=v' }],
      previewId: 'a',
      canApply: true,
      load: async () => new Blob(['1\n00:00:01,000 --> 00:00:02,000\n正常显示']),
    })),
  })
  app.mount(host)
  await vi.waitFor(() => expect(host.textContent).toContain('正常显示'))

  host.querySelector<HTMLButtonElement>('header button[aria-label="复制下载链接"]')!.click()
  await vi.waitFor(() => expect(host.textContent).toContain('复制失败，请重试'))
  expect(host.textContent).toContain('正常显示')
})

it('当前台词渲染逐字填充并按时间更新进度，时间轴保持次级色且非当前行不拆分', async () => {
  const currentTime = ref(1)
  const host = document.createElement('div')
  document.body.append(host)
  const items = [{ id: 'test', label: '字幕.srt', format: 'srt' }]
  const load = async () => new Blob([
    '1\n00:00:01,000 --> 00:00:05,000\n第一句台词\n\n2\n00:00:03,000 --> 00:00:07,000\n第二句台词\n\n3\n00:00:08,000 --> 00:00:10,000\n未播放台词',
  ])
  app = createApp({
    render: () => h(SubtitlePreview, {
      items,
      previewId: 'test',
      currentId: 'test',
      currentTime: currentTime.value,
      load,
    }),
  })
  app.mount(host)
  await vi.waitFor(() => expect(host.querySelectorAll('li')).toHaveLength(3))

  const rows = () => Array.from(host.querySelectorAll<HTMLLIElement>('li'))

  expect(rows()[0]!.classList.contains('subtitle-preview-cue-current')).toBe(true)
  expect(Number(rows()[0]!.style.getPropertyValue('--subtitle-cue-progress'))).toBeCloseTo(0, 6)
  expect(rows()[0]!.querySelectorAll('.subtitle-preview-cue-char')).toHaveLength(5)
  expect(rows()[1]!.querySelectorAll('.subtitle-preview-cue-char')).toHaveLength(0)
  expect(rows()[2]!.querySelectorAll('.subtitle-preview-cue-char')).toHaveLength(0)

  const timecode = rows()[0]!.querySelector('.ui-font-time')!
  expect(timecode.classList.contains('ui-text-muted')).toBe(true)
  expect(timecode.classList.contains('text-primary')).toBe(false)

  currentTime.value = 4
  await nextTick()
  expect(Number(rows()[0]!.style.getPropertyValue('--subtitle-cue-progress'))).toBeCloseTo(0.75, 6)
  expect(Number(rows()[1]!.style.getPropertyValue('--subtitle-cue-progress'))).toBeCloseTo(0.25, 6)
  expect(rows()[0]!.querySelectorAll('.subtitle-preview-cue-char')).toHaveLength(5)
  expect(rows()[1]!.querySelectorAll('.subtitle-preview-cue-char')).toHaveLength(5)
  expect(rows()[2]!.querySelectorAll('.subtitle-preview-cue-char')).toHaveLength(0)
  expect(rows()[1]!.querySelector('.ui-font-time')!.classList.contains('text-primary')).toBe(false)

  currentTime.value = 6.9
  await nextTick()
  expect(rows()[0]!.classList.contains('subtitle-preview-cue-current')).toBe(false)
  expect(rows()[0]!.querySelectorAll('.subtitle-preview-cue-char')).toHaveLength(0)
  expect(rows()[0]!.style.getPropertyValue('--subtitle-cue-progress')).toBe('')
  expect(Number(rows()[1]!.style.getPropertyValue('--subtitle-cue-progress'))).toBeCloseTo(0.975, 6)
})

it('激活台词内的搜索命中仍合并为单个 mark 元素', async () => {
  const host = document.createElement('div')
  document.body.append(host)
  const items = [{ id: 'test', label: '字幕.srt', format: 'srt' }]
  const load = async () => new Blob(['1\n00:00:01,000 --> 00:00:05,000\n你好世界，世界和平'])
  app = createApp({
    render: () => h(SubtitlePreview, {
      items,
      previewId: 'test',
      currentId: 'test',
      currentTime: 2,
      load,
    }),
  })
  app.mount(host)
  await vi.waitFor(() => expect(host.querySelectorAll('li[aria-current="time"]')).toHaveLength(1))

  host.querySelector<HTMLButtonElement>('button[aria-label="搜索台词"]')!.click()
  await nextTick()
  const input = host.querySelector<HTMLInputElement>('input[aria-label="搜索台词"]')!
  input.value = '世界'
  input.dispatchEvent(new Event('input', { bubbles: true }))
  await nextTick()

  const marks = host.querySelectorAll<HTMLElement>('li[aria-current="time"] mark[data-match-index]')
  expect(marks).toHaveLength(2)
  expect(marks[0]!.getAttribute('data-match-index')).toBe('0')
  expect(marks[0]!.textContent).toBe('世界')
  expect(marks[0]!.querySelectorAll('.subtitle-preview-cue-char')).toHaveLength(2)
  expect(marks[1]!.getAttribute('data-match-index')).toBe('1')
  expect(marks[1]!.textContent).toBe('世界')
  expect(marks[1]!.querySelectorAll('.subtitle-preview-cue-char')).toHaveLength(2)
})

it('播放时通过 rAF 平滑推进进度并按倍速缩放，暂停或减少动画时停止推进', async () => {
  const currentTime = ref(1)
  const playing = ref(true)
  const playbackRate = ref(1)
  let now = 1000
  let nextFrameId = 1
  const frames = new Map<number, FrameRequestCallback>()
  vi.spyOn(performance, 'now').mockImplementation(() => now)
  vi.stubGlobal('requestAnimationFrame', vi.fn((callback: FrameRequestCallback) => {
    const id = nextFrameId++
    frames.set(id, callback)
    return id
  }))
  vi.stubGlobal('cancelAnimationFrame', vi.fn((id: number) => {
    frames.delete(id)
  }))

  const flushFrame = (deltaMs: number) => {
    now += deltaMs
    const pending = [...frames.entries()]
    frames.clear()
    for (const [, callback] of pending)
      callback(now)
  }

  const host = document.createElement('div')
  document.body.append(host)
  const items = [{ id: 'test', label: '字幕.srt', format: 'srt' }]
  const load = async () => new Blob(['1\n00:00:01,000 --> 00:00:05,000\n第一句台词'])
  app = createApp({
    render: () => h(SubtitlePreview, {
      items,
      previewId: 'test',
      currentId: 'test',
      currentTime: currentTime.value,
      playing: playing.value,
      playbackRate: playbackRate.value,
      load,
    }),
  })
  app.mount(host)
  await vi.waitFor(() => expect(host.querySelector('li[aria-current="time"]')).not.toBeNull())

  const activeRow = () => host.querySelector<HTMLLIElement>('li[aria-current="time"]')!
  const progress = () => Number(activeRow().style.getPropertyValue('--subtitle-cue-progress'))

  expect(progress()).toBeCloseTo(0, 6)

  flushFrame(200)
  expect(progress()).toBeCloseTo(0.05, 6)

  playbackRate.value = 2
  currentTime.value = 2
  await nextTick()
  flushFrame(200)
  expect(progress()).toBeCloseTo(0.35, 6)

  playing.value = false
  await nextTick()
  const pausedProgress = progress()
  flushFrame(300)
  expect(progress()).toBeCloseTo(pausedProgress, 6)

  setMotionPreference('reduce')
  playing.value = true
  currentTime.value = 2.5
  await nextTick()
  expect(progress()).toBeCloseTo(0.375, 6)
  flushFrame(300)
  expect(progress()).toBeCloseTo(0.375, 6)
})

it('台词间隔播放时通过 rAF 平滑递减剩余进度并按倍速缩放，暂停或减少动画时停止', async () => {
  const currentTime = ref(3)
  const playing = ref(true)
  const playbackRate = ref(1)
  let now = 1000
  let nextFrameId = 1
  const frames = new Map<number, FrameRequestCallback>()
  vi.spyOn(performance, 'now').mockImplementation(() => now)
  vi.stubGlobal('requestAnimationFrame', vi.fn((callback: FrameRequestCallback) => {
    const id = nextFrameId++
    frames.set(id, callback)
    return id
  }))
  vi.stubGlobal('cancelAnimationFrame', vi.fn((id: number) => {
    frames.delete(id)
  }))

  const flushFrame = (deltaMs: number) => {
    now += deltaMs
    const pending = [...frames.entries()]
    frames.clear()
    for (const [, callback] of pending)
      callback(now)
  }

  const host = document.createElement('div')
  document.body.append(host)
  const items = [{ id: 'test', label: '字幕.srt', format: 'srt' }]
  const load = async () => new Blob([
    '1\n00:00:01,000 --> 00:00:03,000\n第一句台词\n\n2\n00:00:07,000 --> 00:00:09,000\n第二句台词',
  ])
  app = createApp({
    render: () => h(SubtitlePreview, {
      items,
      previewId: 'test',
      currentId: 'test',
      currentTime: currentTime.value,
      playing: playing.value,
      playbackRate: playbackRate.value,
      load,
    }),
  })
  app.mount(host)
  await vi.waitFor(() => expect(host.querySelector('li.subtitle-preview-cue-gap')).not.toBeNull())

  const gapRow = () => host.querySelector<HTMLLIElement>('li.subtitle-preview-cue-gap')!
  const remaining = () => Number(gapRow().style.getPropertyValue('--subtitle-gap-remaining'))

  expect(remaining()).toBeCloseTo(1, 6)

  flushFrame(200)
  expect(remaining()).toBeCloseTo(0.95, 6)

  playbackRate.value = 2
  currentTime.value = 4
  await nextTick()
  flushFrame(200)
  expect(remaining()).toBeCloseTo(0.65, 6)

  playing.value = false
  await nextTick()
  const pausedRemaining = remaining()
  flushFrame(300)
  expect(remaining()).toBeCloseTo(pausedRemaining, 6)

  setMotionPreference('reduce')
  playing.value = true
  currentTime.value = 5
  await nextTick()
  expect(remaining()).toBeCloseTo(0.5, 6)
  flushFrame(300)
  expect(remaining()).toBeCloseTo(0.5, 6)
})

it('加载字幕内容时展示多行时间轴骨架屏并在加载完成后替换为真实台词', async () => {
  let resolveLoad!: (blob: Blob) => void
  const load = () => new Promise<Blob>((resolve) => {
    resolveLoad = resolve
  })
  const host = document.createElement('div')
  document.body.append(host)
  app = createApp({
    render: () => h(SubtitlePreview, {
      items: [{ id: 'loading-test', label: '示例字幕.srt', format: 'srt' }],
      previewId: 'loading-test',
      load,
    }),
  })
  app.mount(host)
  await nextTick()

  const region = host.querySelector<HTMLElement>('[role="region"][aria-label="字幕正文"]')!
  expect(region).not.toBeNull()
  expect(region.getAttribute('aria-busy')).toBe('true')

  const status = region.querySelector<HTMLElement>('[role="status"]')!
  expect(status).not.toBeNull()
  expect(status.textContent?.trim()).toBe('正在加载字幕…')

  const skeletonList = status.querySelector<HTMLElement>('[aria-hidden="true"]')!
  expect(skeletonList).not.toBeNull()
  const skeletonRows = [...skeletonList.children]
  expect(skeletonRows).toHaveLength(7)
  skeletonRows.forEach((row, index) => {
    const placeholders = row.querySelectorAll('[data-ui-skeleton]')
    expect(placeholders.length).toBeGreaterThanOrEqual(2)
    expect(placeholders.length).toBeLessThanOrEqual(3)
    expect(row.classList.contains('bg-base-content/[0.03]')).toBe(index % 2 === 1)
  })
  expect(region.querySelectorAll('li')).toHaveLength(0)

  resolveLoad(new Blob(['1\n00:00:01,000 --> 00:00:03,000\n第一句台词\n\n2\n00:00:04,000 --> 00:00:06,000\n第二句台词']))
  await vi.waitFor(() => expect(region.querySelectorAll('li')).toHaveLength(2))

  expect(region.getAttribute('aria-busy')).toBe('false')
  expect(region.querySelectorAll('[data-ui-skeleton]')).toHaveLength(0)
  expect(region.querySelector('[role="status"]')).toBeNull()
  expect(region.textContent).toContain('第一句台词')
  expect(region.textContent).toContain('第二句台词')
})

it('大体积字幕切换显示原文时按块虚拟化渲染，并支持滚动与切回时间轴', async () => {
  const srt = Array.from({ length: 600 }, (_, i) => {
    const startSec = String(i % 60).padStart(2, '0')
    const min = String(Math.floor(i / 60)).padStart(2, '0')
    return `${i + 1}\n00:${min}:${startSec},000 --> 00:${min}:${startSec},500\n第 ${i + 1} 条测试对白 ${'文本'.repeat(24)}\n`
  }).join('\n')

  const host = document.createElement('div')
  document.body.append(host)
  app = createApp({
    render: () => h(SubtitlePreview, {
      items: [{ id: 'huge-srt', label: '超大字幕.srt', format: 'srt' }],
      previewId: 'huge-srt',
      load: async () => new Blob([srt]),
    }),
  })
  app.mount(host)
  await vi.waitFor(() => expect(host.querySelectorAll('li').length).toBeGreaterThan(0))

  const toggle = () => [...host.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent?.trim().startsWith('显示'))!
  expect(toggle().textContent?.trim()).toBe('显示原文')
  toggle().click()

  await vi.waitFor(() => expect(host.querySelectorAll('pre[data-index]').length).toBeGreaterThan(0))
  const initialPres = host.querySelectorAll('pre[data-index]')
  expect(initialPres.length).toBeLessThan(20)
  const initialText = Array.from(initialPres, el => el.textContent ?? '').join('')
  expect(initialText).toContain('第 1 条测试对白')
  expect(initialText).not.toContain('第 600 条测试对白')

  const region = host.querySelector<HTMLElement>('[role="region"][aria-label="字幕正文"]')!
  region.scrollTop = 200_000
  region.dispatchEvent(new Event('scroll'))
  await vi.waitFor(() => {
    const mounted = Array.from(host.querySelectorAll('pre[data-index]'), el => el.textContent ?? '').join('')
    expect(mounted).toContain('第 600 条测试对白')
  })

  expect(toggle().textContent?.trim()).toBe('显示时间轴')
  toggle().click()
  await vi.waitFor(() => expect(host.querySelectorAll('li').length).toBeGreaterThan(0))
  expect(host.querySelectorAll('pre')).toHaveLength(0)
})

it('解析失败回落原文模式的超大无换行文本同样安全虚拟化', async () => {
  const raw = `RAW-BEGIN-${'X'.repeat(60_000)}-RAW-END`
  const host = document.createElement('div')
  document.body.append(host)
  app = createApp({
    render: () => h(SubtitlePreview, {
      items: [{ id: 'fallback-raw', label: 'invalid.srt', format: 'srt' }],
      previewId: 'fallback-raw',
      load: async () => new Blob([raw]),
    }),
  })
  app.mount(host)
  await vi.waitFor(() => expect(host.querySelectorAll('pre[data-index]').length).toBeGreaterThan(0))

  const mounted = [...host.querySelectorAll('pre[data-index]')]
  expect(mounted.length).toBeLessThan(15)
  for (const pre of mounted)
    expect((pre.textContent ?? '').length).toBeLessThanOrEqual(3072)
  expect(mounted[0]?.textContent).toContain('RAW-BEGIN-')
})
