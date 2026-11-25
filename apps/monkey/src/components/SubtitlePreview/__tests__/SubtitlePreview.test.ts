// @vitest-environment jsdom

import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, ref } from 'vue'
import { subtitleEncodingFixtures } from '@/utils/__tests__/fixtures/subtitles/encoding'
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
    expect(!!host.querySelector('p[aria-current="time"]')).toBe(gap)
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
  const position = () => host.querySelector('p[aria-current="time"]')
  expect(position()?.getAttribute('aria-label')).toBe('播放位置，等待下一句')
  expect(position()?.closest('li')?.textContent).toContain('下一句')
  expect(position()?.querySelector('progress')?.value).toBe(0)

  for (const time of [6, 3.5, 2, 0, 11, undefined]) {
    currentTime.value = time
    await nextTick()
    expect(position()).toBeNull()
  }
  currentTime.value = 5
  await nextTick()
  expect(position()?.getAttribute('aria-label')).toBe('播放位置，等待下一句')
  expect(position()?.querySelector('progress')?.value).toBe(50)
  currentTime.value = 5.5
  await nextTick()
  expect(position()?.querySelector('progress')?.value).toBe(75)
  currentId.value = null
  await nextTick()
  expect(position()).toBeNull()
  currentId.value = 'other'
  await nextTick()
  expect(position()).toBeNull()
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

it('仅点击跳转按钮请求跳转，操作名称说明是否会启用字幕', async () => {
  const currentId = ref('zh')
  const seekDisabled = ref(false)
  const seek = vi.fn()
  const close = vi.fn()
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
      canSeek: true,
      seekDisabled: seekDisabled.value,
      load,
      onSeek: seek,
      onApply: (id: string) => currentId.value = id,
      onClose: close,
    }),
  })
  app.mount(host)
  await vi.waitFor(() => expect(host.querySelector('li')).not.toBeNull())
  const line = [...host.querySelectorAll<HTMLElement>('li *')].find(element => element.textContent === 'Hello')!
  expect(line).toBeDefined()
  line.click()
  expect(seek).not.toHaveBeenCalled()
  expect(currentId.value).toBe('zh')

  const time = host.querySelector<HTMLButtonElement>('li button')!
  expect(time.textContent).toContain('跳转')
  expect(time.getAttribute('aria-label')).toBe('使用并跳转到 00:00:01.000')
  expect(time.title).toBe('使用并跳转到 00:00:01.000')
  expect(host.textContent).not.toContain('选择台词以使用此字幕并跳转到对应时间。')
  time.click()
  expect(seek).toHaveBeenCalledWith(1)
  expect(currentId.value).toBe('zh')
  expect(time.textContent).not.toContain('Hello')
  expect(host.querySelector('h3')?.textContent?.trim()).toBe('English')
  const apply = [...host.querySelectorAll('button')].find(button => button.textContent?.trim() === '使用此字幕')!
  apply.click()
  await nextTick()
  expect(currentId.value).toBe('en')
  expect(host.querySelector('h3')?.textContent?.trim()).toBe('English')
  expect(time.textContent).toContain('跳转')
  expect(time.textContent).not.toContain('使用并跳转')
  expect(time.getAttribute('aria-label')).toBe('跳转到 00:00:01.000')
  expect(time.title).toBe('跳转到 00:00:01.000')
  expect(host.textContent).not.toContain('选择台词以跳转到对应时间。')

  seekDisabled.value = true
  await nextTick()
  expect(host.textContent).not.toContain('选择台词以跳转到对应时间。')
  seekDisabled.value = false
  const rawTab = [...host.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent?.trim() === '显示原文')!
  rawTab.click()
  await nextTick()
  expect(host.textContent).not.toContain('选择台词以跳转到对应时间。')
  expect(host.querySelector('aside')).not.toBeNull()
  expect(close).not.toHaveBeenCalled()
})

it('播放器可返回字幕列表或单独关闭台词面板', async () => {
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
  const returnButton = host.querySelector<HTMLButtonElement>('button[aria-label="返回字幕列表"]')
  expect(returnButton).not.toBeNull()
  returnButton!.click()
  expect(back).toHaveBeenCalledOnce()
  expect(close).not.toHaveBeenCalled()
  host.querySelector<HTMLButtonElement>('button[aria-label="关闭字幕内容面板"]')!.click()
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
  app = createApp({
    render: () => h(SubtitlePreview, {
      items,
      previewId: previewId.value,
      currentId: currentId.value,
      canApply: true,
      canReturn: true,
      load: async () => new Blob(['1\n00:00:01,000 --> 00:00:02,000\n台词']),
    }, {
      actions: () => h('button', { 'type': 'button', 'aria-label': '设置', 'title': '设置' }),
    }),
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
  app = createApp({
    render: () => h(SubtitlePreview, {
      items: [{ id: 'a', label: '示例字幕.srt', format: 'srt', downloadUrl: 'https://example.com/sub.srt?k=v' }],
      previewId: 'a',
      canApply: true,
      load: async () => new Blob(['1\n00:00:01,000 --> 00:00:02,000\n正常显示']),
    }),
  })
  app.mount(host)
  await vi.waitFor(() => expect(host.textContent).toContain('正常显示'))

  host.querySelector<HTMLButtonElement>('header button[aria-label="复制下载链接"]')!.click()
  await vi.waitFor(() => expect(host.textContent).toContain('复制失败，请重试'))
  expect(host.textContent).toContain('正常显示')
})
