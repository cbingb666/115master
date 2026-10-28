// @vitest-environment jsdom

import { afterEach, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, ref } from 'vue'
import SubtitlePreview from '../SubtitlePreview.vue'

let app: ReturnType<typeof createApp> | undefined
afterEach(() => {
  app?.unmount()
  document.body.replaceChildren()
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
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

it('点击台词只阅读，只有时间按钮跳转，使用字幕后继续阅读', async () => {
  const currentId = ref('zh')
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

  const time = host.querySelector<HTMLButtonElement>('button[aria-label^="跳转到"]')!
  time.click()
  expect(seek).toHaveBeenCalledWith(1)
  expect(currentId.value).toBe('zh')
  expect(time.textContent).not.toContain('Hello')
  expect(host.querySelector('[aria-label="播放使用的字幕"]')?.textContent).toContain('简体中文')
  const apply = [...host.querySelectorAll('button')].find(button => button.textContent?.trim() === '使用此字幕')!
  apply.click()
  await nextTick()
  expect(currentId.value).toBe('en')
  expect(host.querySelector('[aria-label="播放使用的字幕"]')?.textContent).toContain('English')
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
  host.querySelector<HTMLButtonElement>('button[aria-label="关闭台词面板"]')!.click()
  expect(close).toHaveBeenCalledOnce()
  expect(back).toHaveBeenCalledOnce()
})

it('启用期间保留原字幕信息，失败后可重试当前预览字幕', async () => {
  const applyPending = ref(true)
  const applyError = ref<string | null>(null)
  const apply = vi.fn()
  const host = document.createElement('div')
  document.body.append(host)
  const items = [{ id: 'zh', label: '简体中文', format: 'srt' }, { id: 'en', label: 'English', format: 'srt' }]
  const load = async () => new Blob(['1\n00:00:01,000 --> 00:00:03,000\nHello'])
  app = createApp({
    render: () => h(SubtitlePreview, {
      items,
      previewId: 'en',
      currentId: 'zh',
      canApply: true,
      applyPending: applyPending.value,
      applyError: applyError.value,
      load,
      onApply: apply,
    }),
  })
  app.mount(host)
  await vi.waitFor(() => expect(host.querySelector('li')).not.toBeNull())
  const pending = [...host.querySelectorAll('button')].find(button => button.textContent?.trim() === '正在启用…')
  expect(pending).toBeDefined()
  expect(pending!.disabled).toBe(true)
  expect(host.querySelector('[aria-label="播放使用的字幕"]')?.textContent).toContain('简体中文')
  applyPending.value = false
  applyError.value = '字幕加载失败，请重试'
  await nextTick()
  expect(host.querySelector('[role="alert"]')?.textContent).toContain('字幕加载失败，请重试')
  const retry = [...host.querySelectorAll('button')].find(button => button.textContent?.trim() === '重试启用')!
  expect(retry.disabled).toBe(false)
  retry.click()
  expect(apply).toHaveBeenCalledWith('en')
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
  const host = document.createElement('div')
  document.body.append(host)
  app = createApp({
    render: () => h(SubtitlePreview, {
      items: [{ id: 'download', label, format }],
      previewId: 'download',
      load: async () => new Blob([content]),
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
  expect(downloadedBlob.type).toBe('text/plain;charset=utf-8')
  expect(await downloadedBlob.text()).toBe(content)
  expect(document.querySelector('a[download]')).toBeNull()
  expect(revokeObjectURL).not.toHaveBeenCalled()
  await vi.runAllTimersAsync()
  expect(revokeObjectURL).toHaveBeenCalledExactlyOnceWith('blob:subtitle-download')
})
