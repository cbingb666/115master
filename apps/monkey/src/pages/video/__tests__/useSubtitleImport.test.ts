import type { Share } from '@115master/drive115'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { effectScope, ref } from 'vue'
import { subtitleEncodingFixtures } from '@/utils/__tests__/fixtures/subtitles/encoding'
import { decodeSubtitleText } from '@/utils/encoding'
import { useSubtitleImport } from '../useSubtitleImport'

const boundary = vi.hoisted(() => ({ pick: vi.fn(), resolve: vi.fn(), request: vi.fn() }))

vi.mock('@/components/FileBroswer/useFileBrowserDialog', () => ({
  useFileBrowserDialog: () => ({ pick: boundary.pick }),
}))
vi.mock('@/utils/drive115Instance', () => ({
  drive115: { video: { getFileDownloadUrl: boundary.resolve } },
}))
vi.mock('@/utils/request/gmRequest', () => ({ GMRequestInstance: { get: boundary.request } }))

const scopes: ReturnType<typeof effectScope>[] = []

function file(overrides: Partial<Share.Entity.FileItem> = {}): Share.Entity.FileItem {
  return { fc: 1, fid: '123', n: '电影.SRT', ico: 'srt', pc: 'pick-123', s: 128, iv: 0, u: '', ...overrides } as Share.Entity.FileItem
}

function setup() {
  const initialCid = ref('42')
  const scope = effectScope()
  scopes.push(scope)
  const importer = scope.run(() => useSubtitleImport({ initialCid }))!
  return { importer, initialCid, scope }
}

beforeEach(() => {
  vi.resetAllMocks()
  boundary.pick.mockResolvedValue(file())
  boundary.resolve.mockResolvedValue({ url: { url: 'https://download.example/subtitle.srt' } })
  boundary.request.mockImplementation(async () => new Response('1\n00:00:01,000 --> 00:00:02,000\n你好'))
})

afterEach(() => scopes.splice(0).forEach(scope => scope.stop()))

it.each(subtitleEncodingFixtures)('原始字节回归：从网盘导入 $encoding 字幕保留字节和字符集', async ({ bytes, contentType }) => {
  boundary.request.mockImplementationOnce(async () => new Response(new Blob([bytes], { type: contentType })))
  const { importer } = setup()

  const result = await importer.pick()

  expect(result).not.toBeNull()
  expect(new Uint8Array(await result!.raw!.arrayBuffer())).toEqual(bytes)
  expect(result!.raw!.type).toBe(contentType)
})

it('从当前视频目录选择单个字幕，并按文件标识返回稳定且独立的字幕 ID', async () => {
  const { importer, initialCid } = setup()
  initialCid.value = '99'

  const result = await importer.pick()

  expect(boundary.pick).toHaveBeenCalledWith({ intent: 'file', initialCid: '99', title: '选择字幕', extensions: ['srt', 'vtt', 'ass', 'ssa'] })
  expect(result).toMatchObject({ id: 'drive-subtitle:123', label: '电影.SRT', format: 'srt', source: '网盘字幕', srclang: 'und', kind: 'subtitles' })
  expect(await result?.raw?.text()).toContain('你好')
  expect(boundary.resolve).toHaveBeenCalledWith('pick-123')
  expect(boundary.request).toHaveBeenCalledWith('https://download.example/subtitle.srt', expect.objectContaining({ responseType: 'arraybuffer', redirect: 'follow', signal: expect.any(AbortSignal) }))

  boundary.pick.mockResolvedValueOnce(file({ n: '重命名.srt' }))
  expect((await importer.pick())?.id).toBe(result?.id)
})

it('取消选择不请求文件，也不返回待添加的字幕', async () => {
  boundary.pick.mockResolvedValueOnce(false)
  const { importer } = setup()

  await expect(importer.pick()).resolves.toBeNull()
  expect(boundary.resolve).not.toHaveBeenCalled()
  expect(boundary.request).not.toHaveBeenCalled()
})

it('下载后保留 UTF-16 原始字节，交给显示入口解码', async () => {
  const bytes = new Uint8Array([0xFF, 0xFE, 0x2D, 0x4E, 0x87, 0x65])
  boundary.request.mockImplementationOnce(async () => new Response(bytes))
  const { importer } = setup()

  const result = await importer.pick()

  expect(new Uint8Array(await result!.raw!.arrayBuffer())).toEqual(bytes)
  expect(result!.raw!.type).toBe('')
  expect(await decodeSubtitleText(result!.raw!)).toBe('中文')
})

it.each(['txt', 'mp4'])('拒绝不支持的 %s 文件，不开始下载', async (format) => {
  boundary.pick.mockResolvedValueOnce(file({ n: `字幕.${format}`, ico: format }))
  const { importer } = setup()

  await expect(importer.pick()).rejects.toThrow('请选择 SRT、VTT、ASS 或 SSA 字幕文件')
  expect(boundary.resolve).not.toHaveBeenCalled()
})

it('已知文件超过 5 MiB 时在下载前提示', async () => {
  boundary.pick.mockResolvedValueOnce(file({ s: String(5 * 1024 * 1024 + 1) }))
  const { importer } = setup()

  await expect(importer.pick()).rejects.toThrow('字幕文件不能超过 5 MiB')
  expect(boundary.resolve).not.toHaveBeenCalled()
})

it('再次检查实际下载字节，避免遗漏不准确的文件大小', async () => {
  boundary.request.mockImplementationOnce(async () => new Response(new Uint8Array(5 * 1024 * 1024 + 1)))
  const { importer } = setup()

  await expect(importer.pick()).rejects.toThrow('字幕文件不能超过 5 MiB')
})

it('下载失败和无效直链显示可理解的错误，之后可以重新选择', async () => {
  const { importer } = setup()
  boundary.resolve.mockResolvedValueOnce({ url: { url: 'javascript:alert(1)' } })
  await expect(importer.pick()).rejects.toThrow('字幕链接无效，请重试')
  expect(boundary.request).not.toHaveBeenCalled()

  boundary.request.mockRejectedValueOnce(new TypeError('Failed to fetch'))
  await expect(importer.pick()).rejects.toThrow('网盘字幕加载失败，请重试')
  await expect(importer.pick()).resolves.toMatchObject({ id: 'drive-subtitle:123' })
})

it('离开页面后取消下载，不再返回旧字幕', async () => {
  let finish!: (value: { url: { url: string } }) => void
  boundary.resolve.mockReturnValueOnce(new Promise(resolve => finish = resolve))
  const { importer, scope } = setup()
  const loading = importer.pick()
  await vi.waitFor(() => expect(boundary.resolve).toHaveBeenCalledOnce())

  scope.stop()
  finish({ url: { url: 'https://download.example/old.srt' } })

  await expect(loading).resolves.toBeNull()
  expect(boundary.request).not.toHaveBeenCalled()
})

it('允许选择并下载 SSA 网盘字幕', async () => {
  boundary.pick.mockResolvedValueOnce(file({ n: '字幕.SSA', ico: 'ssa' }))
  const { importer } = setup()
  await expect(importer.pick()).resolves.toMatchObject({ format: 'ssa', label: '字幕.SSA' })
  expect(boundary.request).toHaveBeenCalledOnce()
})
