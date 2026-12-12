// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { effectScope, shallowRef } from 'vue'
import { useVideoNfo } from '../useVideoNfo'

const mocks = vi.hoisted(() => ({ list: vi.fn(), download: vi.fn(), get: vi.fn() }))
vi.mock('@/hooks/useDriveList/query', () => ({ fetchDriveListPage: mocks.list }))
vi.mock('@/utils/drive115Instance', () => ({ drive115: { video: { getFileDownloadUrl: mocks.download } } }))
vi.mock('@/utils/request/gmRequest', () => ({ GMRequestInstance: { get: mocks.get } }))

const video = { file_id: '8', file_name: '河岸.S01E03.mkv', parent_id: '42' }
function file(n: string, fid = n, cid = '42') {
  return { n, fid, cid, pc: fid, fc: 1, iv: n.endsWith('.mkv') ? 1 : 0, u: 'https://images.example/cover' }
}

const scopes: ReturnType<typeof effectScope>[] = []
function setup(items: ReturnType<typeof file>[], total = items.length) {
  const current = shallowRef<typeof video | undefined>(video)
  mocks.list.mockResolvedValueOnce({ items, total })
  const scope = effectScope()
  scopes.push(scope)
  return { current, ...scope.run(() => useVideoNfo(() => current.value))! }
}

beforeEach(() => {
  vi.resetAllMocks()
  mocks.download.mockResolvedValue({ url: { url: 'https://download.example/file' } })
  mocks.get.mockImplementation(async () => new Response('<episodedetails><title>夜渡</title><showtitle>河岸</showtitle><season>1</season><episode>3</episode></episodedetails>'))
})
afterEach(() => scopes.splice(0).forEach(scope => scope.stop()))

it('同名 NFO 优先于 movie.nfo，匹配单集及同目录海报', async () => {
  const { details } = setup([
    file(video.file_name, '8'),
    file('movie.nfo'),
    file('河岸.S01E03.NFO', '9'),
    file('河岸.S01E03-poster.jpg'),
  ])
  await vi.waitFor(() => expect(details.value).toMatchObject({
    episode: '河岸 · 第 1 季 · 第 3 集',
    title: '夜渡',
    artwork: [{ role: 'poster' }],
  }))
  expect(mocks.download).toHaveBeenCalledExactlyOnceWith('9', expect.any(AbortSignal))
  expect(mocks.list).toHaveBeenCalledOnce()
})

it('仅在确认当前视频是目录中唯一视频时采用 movie.nfo', async () => {
  const { details } = setup([file(video.file_name, '8'), file('Movie.NFO')])
  await vi.waitFor(() => expect(details.value?.title).toBe('夜渡'))
})

it('多视频目录不套用 movie.nfo，忽略其他目录同名项及相近文件名', async () => {
  const { details, loading } = setup([
    file(video.file_name, '8'),
    file('另一个.mkv'),
    file('movie.nfo'),
    file('河岸.S01E03.nfo', '9', '404'),
    file('河岸.S01E030.nfo'),
  ])
  await vi.waitFor(() => expect(loading.value).toBe(false))
  expect(mocks.download).not.toHaveBeenCalled()
  expect(details.value).toBeUndefined()
})

it('分页目录按完整文件名补查，过滤子目录结果，不重复列目录', async () => {
  const { details } = setup([file(video.file_name, '8'), file('movie.nfo')], 230)
  mocks.list.mockResolvedValueOnce({ items: [file('河岸.S01E03.nfo', '10', '43'), file('河岸.S01E03.nfo', '9')] })
    .mockResolvedValue({ items: [] })
  await vi.waitFor(() => expect(details.value?.title).toBe('夜渡'))
  expect(mocks.list).toHaveBeenNthCalledWith(2, expect.objectContaining({ search: true, cid: '42', keyword: '河岸.S01E03.nfo' }), expect.any(AbortSignal))
  expect(mocks.list.mock.calls.filter(([request]) => !request.search)).toHaveLength(1)
  expect(mocks.download).toHaveBeenCalledExactlyOnceWith('9', expect.any(AbortSignal))
})

it.each(['纯文本', '<movie/>', '<movie>缺少结尾'])('无有效详情时跳过 NFO 来源：%s', async (raw) => {
  mocks.get.mockResolvedValueOnce(new Response(raw))
  const { loading, details } = setup([file('河岸.S01E03.nfo')])
  await vi.waitFor(() => expect(loading.value).toBe(false))
  expect(details.value).toBeUndefined()
})

it('切换无番号视频及关闭展示时取消请求，迟到的正文不会覆盖当前影片', async () => {
  let resolve!: (response: Response) => void
  const pending = new Promise<Response>((done) => {
    resolve = done
  })
  mocks.get.mockReturnValueOnce(pending)
  const { current, details } = setup([file('河岸.S01E03.nfo')])
  await vi.waitFor(() => expect(mocks.get).toHaveBeenCalledOnce())
  const first = mocks.download.mock.calls[0]![1] as AbortSignal
  mocks.list.mockResolvedValueOnce({ items: [file('星空.nfo')], total: 1 })
  current.value = { ...video, file_id: '12', file_name: '星空.mp4' }
  expect(first.aborted).toBe(true)
  await vi.waitFor(() => expect(details.value?.title).toBe('夜渡'))
  resolve(new Response('<movie><title>旧资料</title></movie>'))
  await pending
  expect(details.value?.title).toBe('夜渡')
  current.value = undefined
  expect(details.value).toBeUndefined()
  expect(mocks.download.mock.calls[1]![1].aborted).toBe(true)
})
