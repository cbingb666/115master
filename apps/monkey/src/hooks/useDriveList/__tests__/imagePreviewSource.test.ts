import type { Share } from '@115master/drive115'
import type { DriveListPage } from '../query'
import { beforeEach, expect, it, vi } from 'vitest'
import { schedulePreviewRequest } from '@/components/ImagePreviewer/previewRequests'
import { getFilesItemId } from '@/utils/filesItem'
import { createImagePreviewCache, createImagePreviewSource } from '../imagePreviewSource'
import { fetchDriveListPage } from '../query'

vi.mock('../query', () => ({ fetchDriveListPage: vi.fn() }))
vi.mock('@/components/ImagePreviewer/previewRequests', () => ({
  schedulePreviewRequest: vi.fn((task: (signal: AbortSignal) => Promise<unknown>, signal: AbortSignal) => task(signal)),
}))

const request = { area: 'search', cid: '42', page: 2, size: 2, search: true, keyword: 'picture', tags: 'tag', date: '', star: '', suffix: '', type: '', fc: '', nf: '', order: 'file_name', asc: 1, fcMix: 1 }
function file(id: string, image = true): Share.Entity.FilesItem {
  return { fid: id, pc: id, fc: 1, n: `${id}.jpg`, u: image ? `https://example.test/${id}.jpg` : '' } as Share.Entity.FilesItem
}
function page(number: number, items = [file(`${number}-a`), file(`${number}-b`)]): DriveListPage {
  return { page: number, size: 2, items, total: 8, path: [], order: 'file_name', asc: 1, fcMix: 1 }
}
function source(pages = [page(2)]) {
  return createImagePreviewSource({ request, pages, startItem: pages.find(value => value.page === 2)!.items[0]! })
}
beforeEach(() => vi.clearAllMocks())

it('starts at the selected infinite page and reuses adjacent loaded pages without API calls', async () => {
  const preview = source([page(1), page(2), page(3)])
  expect(preview.initialPage).toBe(2)
  expect(preview.totalPages).toBe(4)
  expect(preview.initial.map(getFilesItemId)).toEqual(['2-a', '2-b'])
  await expect(preview.load(-1, new AbortController().signal)).resolves.toMatchObject({ page: 1, hasMore: false })
  await expect(preview.load(1, new AbortController().signal)).resolves.toMatchObject({ page: 3, hasMore: true })
  expect(fetchDriveListPage).not.toHaveBeenCalled()
  expect(schedulePreviewRequest).not.toHaveBeenCalled()
})

it('keeps the complete query and only loads one page even when it has no images', async () => {
  vi.mocked(fetchDriveListPage).mockResolvedValue(page(3, [file('document', false)]))
  const preview = source()
  await expect(preview.load(1, new AbortController().signal)).resolves.toMatchObject({ page: 3, items: [expect.objectContaining({ u: '' })], hasMore: true })
  expect(fetchDriveListPage).toHaveBeenCalledExactlyOnceWith({ ...request, page: 3 }, expect.any(AbortSignal), { singleEndpoint: true })
  expect(request.page).toBe(2)
})

it('does not retry a failure or advance its cursor before a successful explicit retry', async () => {
  vi.mocked(fetchDriveListPage).mockRejectedValueOnce(new Error('请求暂不可用')).mockResolvedValueOnce(page(3))
  const preview = source()
  await expect(preview.load(1, new AbortController().signal)).rejects.toThrow('请求暂不可用')
  expect(fetchDriveListPage).toHaveBeenCalledTimes(1)
  await expect(preview.load(1, new AbortController().signal)).resolves.toMatchObject({ page: 3 })
  expect(fetchDriveListPage).toHaveBeenCalledTimes(2)
  expect(vi.mocked(fetchDriveListPage).mock.calls.every(([input]) => input.page === 3)).toBe(true)
})

it.each(['caller', 'source'] as const)('rejects a late result after %s cancellation and makes no follow-up request', async (origin) => {
  let resolve!: (value: DriveListPage) => void
  vi.mocked(fetchDriveListPage).mockReturnValue(new Promise(done => resolve = done))
  const preview = source()
  const controller = new AbortController()
  const pending = preview.load(1, controller.signal)
  const rejection = expect(pending).rejects.toMatchObject({ name: 'AbortError' })
  if (origin === 'caller')
    controller.abort()
  else
    preview.dispose()
  resolve(page(3))
  await rejection
  expect(vi.mocked(fetchDriveListPage).mock.calls[0]![1]!.aborted).toBe(true)
  expect(fetchDriveListPage).toHaveBeenCalledTimes(1)
})

it('blocks overlapping page requests and permits a new load after completion', async () => {
  let resolve!: (value: DriveListPage) => void
  vi.mocked(fetchDriveListPage).mockReturnValue(new Promise(done => resolve = done))
  const preview = source()
  const first = preview.load(1, new AbortController().signal)
  await expect(preview.load(-1, new AbortController().signal)).rejects.toThrow('正在加载')
  expect(fetchDriveListPage).toHaveBeenCalledTimes(1)
  resolve(page(3))
  await first
  vi.mocked(fetchDriveListPage).mockResolvedValue(page(1))
  await expect(preview.load(-1, new AbortController().signal)).resolves.toMatchObject({ page: 1 })
})

it('does not mistake mixed-list totals or offsets for image positions', () => {
  const preview = source([page(2, [file('picture'), file('document', false)])])
  expect(preview.getImagePosition('picture')).toEqual({ index: undefined, total: undefined, loaded: 1 })
  expect(fetchDriveListPage).not.toHaveBeenCalled()
})

it('counts a known prefix without claiming an unknown image total', () => {
  const preview = source([
    page(1, [file('document', false), file('first')]),
    page(2, [file('second'), file('third')]),
    page(4, [file('last')]),
  ])
  expect(preview.getImagePosition('third')).toEqual({ index: 3, total: undefined, loaded: 4 })
  expect(preview.getImagePosition('last')).toEqual({ index: undefined, total: undefined, loaded: 4 })
  expect(fetchDriveListPage).not.toHaveBeenCalled()
})

it('reports complete image positions after the missing page arrives, excluding non-images and duplicates', async () => {
  const preview = source([
    page(1, [file('document', false), file('first')]),
    page(2, [file('second'), file('third')]),
    page(4, [file('fourth'), file('last')]),
  ])
  expect(preview.getImagePosition('last')).toEqual({ index: undefined, total: undefined, loaded: 5 })
  expect(preview.getImagePosition('third')).toEqual({ index: 3, total: undefined, loaded: 5 })
  vi.mocked(fetchDriveListPage).mockResolvedValue(page(3, [file('third'), file('fourth')]))
  await preview.load(1, new AbortController().signal)
  expect(preview.getImagePosition('last')).toEqual({ index: 5, total: 5, loaded: 5 })
  expect(preview.getImagePosition('missing')).toEqual({ index: undefined, total: 5, loaded: 5 })
  expect(fetchDriveListPage).toHaveBeenCalledTimes(1)
})

it('updates image totals when a reused page supplies a newer list total', async () => {
  const preview = source([
    page(1),
    page(2),
    { ...page(3), total: 6 },
  ])
  expect(preview.getImagePosition('3-b')).toEqual({ index: 6, total: undefined, loaded: 6 })
  await preview.load(1, new AbortController().signal)
  expect(preview.totalPages).toBe(3)
  expect(preview.getImagePosition('3-b')).toEqual({ index: 6, total: 6, loaded: 6 })
  expect(fetchDriveListPage).not.toHaveBeenCalled()
})

it('does not assume every unseen item in an image-filtered list has a usable preview', () => {
  const preview = createImagePreviewSource({
    request: { ...request, type: '2' },
    pages: [page(2)],
    startItem: file('2-a'),
  })
  expect(preview.getImagePosition('2-a')).toEqual({ index: undefined, total: undefined, loaded: 2 })
  preview.dispose()
  expect(preview.getImagePosition('2-a')).toEqual({ index: undefined, total: undefined, loaded: 0 })
})

function indexPage(items: Share.Entity.FilesItem[], total = items.length): DriveListPage {
  return { ...page(1, items), size: 1000, total }
}

it('indexes mixed metadata without adding preview pages or changing the query scope', async () => {
  const items = [file('first'), file('doc', false), file('second'), file('third'), file('third'), file('fourth'), file('doc-2', false), file('last')]
  const original = { ...request, date: '2026-10', suffix: 'jpg', star: '1', fc: '2', nf: '0' }
  vi.mocked(fetchDriveListPage).mockResolvedValue(indexPage(items))
  const preview = createImagePreviewSource({ request: original, pages: [page(2, items.slice(2, 4))], startItem: items[3]! })

  await preview.prepareImagePositions()

  expect(preview.getImagePosition('third')).toEqual({ index: 3, total: 5, loaded: 5 })
  expect(preview.getImagePosition('last')).toEqual({ index: 5, total: 5, loaded: 5 })
  expect(preview.initial.map(getFilesItemId)).toEqual(['second', 'third'])
  expect(preview.initialPage).toBe(2)
  expect(preview.hasPrevious).toBe(true)
  expect(preview.hasNext).toBe(true)
  expect(fetchDriveListPage).toHaveBeenCalledExactlyOnceWith({ ...original, page: 1, size: 1000 }, expect.any(AbortSignal), { singleEndpoint: true })
  await expect(preview.load(1, new AbortController().signal)).resolves.toMatchObject({ page: 3, items: items.slice(4, 6) })
  expect(fetchDriveListPage).toHaveBeenCalledTimes(1)
})

it('shares an in-flight index batch with navigation and concurrent preparation', async () => {
  let resolve!: (value: DriveListPage) => void
  vi.mocked(fetchDriveListPage).mockReturnValue(new Promise(done => resolve = done))
  const preview = source()
  const indexing = preview.prepareImagePositions()
  expect(preview.prepareImagePositions()).toBe(indexing)
  const navigation = preview.load(1, new AbortController().signal)
  expect(fetchDriveListPage).toHaveBeenCalledTimes(1)
  resolve(indexPage([1, 2, 3, 4].flatMap(number => page(number).items)))
  await indexing
  await expect(navigation).resolves.toMatchObject({ page: 3 })
  expect(fetchDriveListPage).toHaveBeenCalledTimes(1)
  expect(preview.getImagePosition('4-b')).toMatchObject({ index: 8, total: 8 })
})

it('cancels a navigation wait without cancelling its shared metadata batch', async () => {
  let resolve!: (value: DriveListPage) => void
  vi.mocked(fetchDriveListPage).mockReturnValue(new Promise(done => resolve = done))
  const preview = source()
  const indexing = preview.prepareImagePositions()
  const controller = new AbortController()
  const navigation = preview.load(1, controller.signal)
  const rejection = expect(navigation).rejects.toMatchObject({ name: 'AbortError' })
  controller.abort()
  await rejection
  expect(vi.mocked(fetchDriveListPage).mock.calls[0]![1]!.aborted).toBe(false)
  resolve(indexPage([1, 2, 3, 4].flatMap(number => page(number).items)))
  await indexing
  await expect(preview.load(1, new AbortController().signal)).resolves.toMatchObject({ page: 3 })
  expect(fetchDriveListPage).toHaveBeenCalledTimes(1)
})

it('keeps shared metadata after close and reopens without another index request', async () => {
  const cache = createImagePreviewCache()
  vi.mocked(fetchDriveListPage).mockResolvedValue(indexPage([1, 2, 3, 4].flatMap(number => page(number).items)))
  const options = { request, pages: [page(2)], startItem: file('2-a'), cache }
  const first = createImagePreviewSource(options)
  await first.prepareImagePositions()
  expect(first.getImagePosition('2-a')).toMatchObject({ index: 3, total: 8 })
  first.dispose()
  expect(first.getImagePosition('2-a')).toEqual({ index: undefined, total: undefined, loaded: 0 })
  expect(cache.get(4)).toBeDefined()
  const second = createImagePreviewSource(options)
  await second.prepareImagePositions()
  expect(second.getImagePosition('2-a')).toMatchObject({ index: 3, total: 8 })
  expect(fetchDriveListPage).toHaveBeenCalledTimes(1)
})

it('updates positions after shared pages change and clears ranks with the list snapshot', async () => {
  const cache = createImagePreviewCache()
  const pages = [1, 2, 3, 4].map(number => page(number))
  const startItem = file('2-a')
  const first = createImagePreviewSource({ request, pages, startItem, cache })
  expect(first.getImagePosition('2-a')).toEqual({ index: 3, total: 8, loaded: 8 })
  first.dispose()

  const changed = [file('2-b', false), { ...startItem, u: 'https://example.test/new-preview.jpg' }]
  const second = createImagePreviewSource({ request, pages: [page(2, changed)], startItem, cache })
  await second.prepareImagePositions()
  expect(second.getImagePosition('2-a')).toEqual({ index: 3, total: 7, loaded: 7 })
  expect(second.getImagePosition('3-a')).toEqual({ index: 4, total: 7, loaded: 7 })
  expect(second.initial).toEqual(changed)
  second.dispose()

  cache.clear()
  const third = createImagePreviewSource({ request, pages: [page(2)], startItem, cache })
  expect(third.getImagePosition('2-a')).toEqual({ index: undefined, total: undefined, loaded: 2 })
  expect(fetchDriveListPage).not.toHaveBeenCalled()
})

it('skips fully cached aligned batches and splits the final batch into original pages', async () => {
  const total = 1004
  const cache = createImagePreviewCache()
  for (let number = 1; number <= 500; number++)
    cache.set(number, { ...page(number), total })
  const last = [501, 502].flatMap(number => page(number).items)
  vi.mocked(fetchDriveListPage).mockResolvedValue({ ...indexPage(last, total), page: 2 })
  const preview = createImagePreviewSource({ request, pages: [cache.get(2)!], startItem: file('2-a'), cache })
  await preview.prepareImagePositions()
  expect(fetchDriveListPage).toHaveBeenCalledExactlyOnceWith({ ...request, page: 2, size: 1000 }, expect.any(AbortSignal), { singleEndpoint: true })
  expect(cache.get(501)).toMatchObject({ page: 501, size: 2, items: last.slice(0, 2), total })
  expect(preview.getImagePosition('502-b')).toMatchObject({ index: 1004, total: 1004 })
})

it('aligns batches to the original page size and awaits each scheduled request', async () => {
  const original = { ...request, size: 300 }
  const items = Array.from({ length: 1500 }, (_, index) => file(`image-${index}`))
  const initial = { ...page(2, items.slice(300, 600)), size: 300, total: 1500 }
  let resolve!: (value: DriveListPage) => void
  vi.mocked(fetchDriveListPage).mockReturnValueOnce(new Promise(done => resolve = done)).mockResolvedValueOnce({ ...initial, page: 2, size: 900, items: items.slice(900) })
  const preview = createImagePreviewSource({ request: original, pages: [initial], startItem: items[300]! })
  const indexing = preview.prepareImagePositions()
  expect(fetchDriveListPage).toHaveBeenCalledTimes(1)
  resolve({ ...initial, page: 1, size: 900, items: items.slice(0, 900) })
  await indexing
  expect(vi.mocked(fetchDriveListPage).mock.calls.map(([input]) => ({ page: input.page, size: input.size }))).toEqual([
    { page: 1, size: 900 },
    { page: 2, size: 900 },
  ])
  expect(schedulePreviewRequest).toHaveBeenCalledTimes(2)
  expect(preview.getImagePosition('image-1499')).toMatchObject({ index: 1500, total: 1500 })
  await expect(preview.load(1, new AbortController().signal)).resolves.toMatchObject({ page: 3, items: items.slice(600, 900) })
  expect(fetchDriveListPage).toHaveBeenCalledTimes(2)
})

it.each([
  { failure: 'total', expectedMessage: '图片列表发生变化或响应不完整，请重新打开预览' },
  { failure: 'truncated', expectedMessage: '图片列表发生变化或响应不完整，请重新打开预览' },
  { failure: 'failure', expectedMessage: '请求暂不可用' },
] as const)('does not claim a complete index or retry after $failure failure', async ({ failure, expectedMessage }) => {
  const items = [1, 2, 3, 4].flatMap(number => page(number).items)
  if (failure === 'failure')
    vi.mocked(fetchDriveListPage).mockRejectedValue(new Error('请求暂不可用'))
  else
    vi.mocked(fetchDriveListPage).mockResolvedValue(indexPage(failure === 'truncated' ? items.slice(0, 7) : items, failure === 'total' ? 9 : 8))
  const preview = source()
  const first = preview.prepareImagePositions()
  const firstCause = await first.catch((error: unknown) => error)
  await expect(first).rejects.toThrow(expectedMessage)
  const second = preview.prepareImagePositions()
  const secondCause = await second.catch((error: unknown) => error)
  expect(second).toBe(first)
  expect(secondCause).toBe(firstCause)
  await expect(second).rejects.toThrow(expectedMessage)
  expect(preview.getImagePosition('2-a').total).toBeUndefined()
  expect(fetchDriveListPage).toHaveBeenCalledTimes(1)
})

it('aborts metadata preparation on close and ignores a late batch', async () => {
  let resolve!: (value: DriveListPage) => void
  vi.mocked(fetchDriveListPage).mockReturnValue(new Promise(done => resolve = done))
  const cache = createImagePreviewCache()
  const preview = createImagePreviewSource({ request, pages: [page(2)], startItem: file('2-a'), cache })
  const indexing = preview.prepareImagePositions()
  const rejection = expect(indexing).rejects.toMatchObject({ name: 'AbortError' })
  preview.dispose()
  await rejection
  expect(vi.mocked(fetchDriveListPage).mock.calls[0]![1]!.aborted).toBe(true)
  resolve(indexPage([1, 2, 3, 4].flatMap(number => page(number).items)))
  await Promise.resolve()
  await Promise.resolve()
  expect(cache.get(1)).toBeUndefined()
  expect(cache.get(2)).toBeDefined()
  expect(cache.get(3)).toBeUndefined()
  expect(cache.get(4)).toBeUndefined()
  expect(fetchDriveListPage).toHaveBeenCalledTimes(1)
})

it('leaves an indexing failure paused but still permits cached navigation', async () => {
  vi.mocked(fetchDriveListPage).mockRejectedValue(new Error('预览请求暂时暂停'))
  const preview = source([page(1), page(2), page(3)])
  await expect(preview.prepareImagePositions()).rejects.toThrow('预览请求暂时暂停')
  await expect(preview.load(1, new AbortController().signal)).resolves.toMatchObject({ page: 3 })
  await expect(preview.prepareImagePositions()).rejects.toThrow('预览请求暂时暂停')
  expect(fetchDriveListPage).toHaveBeenCalledTimes(1)
  expect(schedulePreviewRequest).toHaveBeenCalledTimes(1)
})

it('does not retry a failed navigation request while preparing the same batch', async () => {
  let reject!: (cause: Error) => void
  vi.mocked(fetchDriveListPage).mockReturnValue(new Promise((_, fail) => reject = fail))
  const preview = source()
  const navigation = preview.load(1, new AbortController().signal)
  const navigationFailure = expect(navigation).rejects.toThrow('分页请求失败')
  const indexing = preview.prepareImagePositions()
  const indexFailure = expect(indexing).rejects.toThrow('分页请求失败')
  reject(new Error('分页请求失败'))
  await navigationFailure
  await indexFailure
  await expect(preview.prepareImagePositions()).rejects.toThrow('分页请求失败')
  expect(fetchDriveListPage).toHaveBeenCalledTimes(1)
  expect(schedulePreviewRequest).toHaveBeenCalledTimes(1)
})

it('does not infer later image ranks across a truncated cached prefix', () => {
  const preview = source([page(1, [file('first')]), page(2), page(3), page(4)])
  expect(preview.getImagePosition('2-a')).toEqual({ index: undefined, total: undefined, loaded: 7 })
  expect(fetchDriveListPage).not.toHaveBeenCalled()
})
