import type { Share } from '@115master/drive115'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { effectScope, ref } from 'vue'
import { useDriveSubtitlePreview } from '../useSubtitlePreview'

const boundary = vi.hoisted(() => ({ resolve: vi.fn(), request: vi.fn() }))

vi.mock('@/utils/drive115Instance', () => ({
  drive115: { video: { getFileDownloadUrl: boundary.resolve } },
}))
vi.mock('@/utils/request/gmRequest', () => ({ GMRequestInstance: { get: boundary.request } }))

const scopes: ReturnType<typeof effectScope>[] = []

function file(fid: string, format = 'srt'): Share.Entity.FileItem {
  return { fc: 1, fid, n: `字幕${fid}.${format}`, ico: format, pc: `pick-${fid}`, iv: 0, u: '' } as Share.Entity.FileItem
}

function setup() {
  const active = ref(true)
  const list = ref<Share.Entity.FilesItem[]>([file('1'), file('2', 'ASS'), file('3', 'mp4')])
  const scope = effectScope()
  scopes.push(scope)
  const preview = scope.run(() => useDriveSubtitlePreview({ items: list, active }))!
  return { preview, list, active }
}

beforeEach(() => {
  vi.clearAllMocks()
  boundary.resolve.mockResolvedValue({ url: { url: 'https://download.example/subtitle.srt' } })
  boundary.request.mockResolvedValue(new Response('1\n00:00:01,000 --> 00:00:02,000\n你好'))
})

afterEach(() => scopes.splice(0).forEach(scope => scope.stop()))

it('仅列出字幕文件，打开与切换均不改变原列表，离开当前访问即关闭', () => {
  const { preview, list, active } = setup()
  const original = list.value

  expect(preview.items.value).toEqual([
    { id: '1', label: '字幕1.srt', format: 'srt', source: '115' },
    { id: '2', label: '字幕2.ASS', format: 'ass', source: '115' },
  ])
  expect(preview.open(list.value[0]!)).toBe(true)
  expect(preview.previewId.value).toBe('1')
  expect(preview.open(list.value[1]!)).toBe(true)
  expect(preview.previewId.value).toBe('2')
  expect(preview.open(list.value[2]!)).toBe(false)
  expect(preview.previewId.value).toBe('2')
  expect(list.value).toBe(original)
  active.value = false
  expect(preview.previewId.value).toBeUndefined()
  active.value = true
  expect(preview.previewId.value).toBeUndefined()
})

it('按当前字幕提取码取得内容，透传取消信号并保留原始字节', async () => {
  const { preview } = setup()
  const controller = new AbortController()

  const raw = await preview.load('2', controller.signal)

  expect(boundary.resolve).toHaveBeenCalledWith('pick-2')
  expect(boundary.request).toHaveBeenCalledWith('https://download.example/subtitle.srt', {
    signal: controller.signal,
    responseType: 'arraybuffer',
    redirect: 'follow',
  })
  expect(await raw.text()).toContain('你好')
})

it('保留短字幕的原始字节和响应字符集声明', async () => {
  const bytes = new Uint8Array([0xA4, 0xA4, 0xA4, 0xE5])
  boundary.request.mockResolvedValueOnce(new Response(bytes, { headers: { 'Content-Type': 'text/plain; charset=big5' } }))
  const { preview } = setup()

  const raw = await preview.load('1', new AbortController().signal)

  expect(new Uint8Array(await raw.arrayBuffer())).toEqual(bytes)
  expect(raw.type).toBe('text/plain; charset=big5')
})

it('关闭请求后不再开始读取直链，失败可重试', async () => {
  const { preview } = setup()
  const controller = new AbortController()
  let finish: (value: { url: { url: string } }) => void = () => {}
  boundary.resolve.mockReturnValueOnce(new Promise(resolve => finish = resolve))

  const loading = preview.load('1', controller.signal)
  controller.abort()
  finish({ url: { url: 'https://download.example/stale.srt' } })
  await expect(loading).rejects.toMatchObject({ name: 'AbortError' })
  expect(boundary.request).not.toHaveBeenCalled()

  boundary.request.mockRejectedValueOnce(new Error('网络暂时不可用'))
  await expect(preview.load('1', new AbortController().signal)).rejects.toThrow('网络暂时不可用')
  await expect(preview.load('1', new AbortController().signal)).resolves.toBeInstanceOf(Blob)
})

it('拒绝无效直链和失败的 HTTP 响应，不将错误页面作为字幕', async () => {
  const { preview } = setup()
  boundary.resolve.mockResolvedValueOnce({ url: { url: 'javascript:alert(1)' } })
  await expect(preview.load('1', new AbortController().signal)).rejects.toThrow('字幕链接无效')
  expect(boundary.request).not.toHaveBeenCalled()

  boundary.request.mockResolvedValueOnce(new Response('Forbidden', { status: 403 }))
  await expect(preview.load('1', new AbortController().signal)).rejects.toThrow('字幕加载失败')
})
