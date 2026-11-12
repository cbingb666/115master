import type { Share } from '@115master/drive115'
import type { ImagePreviewPage, ImagePreviewSource } from '@/hooks/useDriveList/imagePreviewSource'
import { expect, it, vi } from 'vitest'
import { createImagePageBuffer } from '../imagePageBuffer'

function page(number: number, hasMore = true, empty = false): ImagePreviewPage {
  return {
    page: number,
    hasMore,
    items: empty ? [] : [{ fc: 1, fid: String(number), pc: `image-${number}`, n: `图片${number}.jpg`, u: `https://example.test/${number}.jpg` } as Share.Entity.FileItem],
  }
}

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (cause: unknown) => void
  const promise = new Promise<T>((done, fail) => {
    resolve = done
    reject = fail
  })
  return { promise, resolve, reject }
}

function setup(load = vi.fn<ImagePreviewSource['load']>()) {
  const controller = new AbortController()
  const source: ImagePreviewSource = {
    signal: controller.signal,
    initial: page(2).items,
    initialPage: 2,
    totalPages: 4,
    hasPrevious: true,
    hasNext: true,
    load,
    dispose: () => controller.abort(),
  }
  return { source, load, buffer: createImagePageBuffer(source) }
}

it('提前准备一页并复用进行中的请求，不改变当前图库；最后一页仍可被消费', async () => {
  const result = deferred<ImagePreviewPage>()
  const { source, load, buffer } = setup(vi.fn<ImagePreviewSource['load']>().mockReturnValue(result.promise))
  const initial = [...source.initial]
  buffer.prefetch(1)
  buffer.prefetch(1)
  const take = buffer.take(1, new AbortController().signal)
  await Promise.resolve()
  expect(load).toHaveBeenCalledTimes(1)
  expect(source.initial).toEqual(initial)
  Object.defineProperty(source, 'hasNext', { get: () => false })
  expect(buffer.hasMore(1)).toBe(true)
  result.resolve(page(3, false))
  await expect(take).resolves.toEqual(page(3, false))
  expect(buffer.hasMore(1)).toBe(false)
  buffer.dispose()
})

it('前后方向的预加载串行执行，各只保留一页', async () => {
  const forward = deferred<ImagePreviewPage>()
  const backward = deferred<ImagePreviewPage>()
  const { load, buffer } = setup(vi.fn<ImagePreviewSource['load']>()
    .mockReturnValueOnce(forward.promise)
    .mockReturnValueOnce(backward.promise))
  buffer.prefetch(1)
  buffer.prefetch(-1)
  await Promise.resolve()
  expect(load).toHaveBeenCalledTimes(1)
  forward.resolve(page(3))
  await buffer.take(1, new AbortController().signal)
  await Promise.resolve()
  expect(load).toHaveBeenCalledTimes(2)
  expect(load.mock.calls.map(([direction]) => direction)).toEqual([1, -1])
  backward.resolve(page(1, false))
  await expect(buffer.take(-1, new AbortController().signal)).resolves.toEqual(page(1, false))
  buffer.dispose()
})

it('预取空图片页后不会继续自动扫描目录', async () => {
  const { load, buffer } = setup(vi.fn<ImagePreviewSource['load']>().mockResolvedValue(page(3, true, true)))
  buffer.prefetch(1)
  await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(1))
  buffer.prefetch(1)
  buffer.prefetch(1)
  await expect(buffer.take(1, new AbortController().signal)).resolves.toEqual(page(3, true, true))
  expect(load).toHaveBeenCalledTimes(1)
  buffer.dispose()
})

it('预取失败后停止自动请求，显式翻页可重试且不会跳过失败页', async () => {
  const { load, buffer } = setup(vi.fn<ImagePreviewSource['load']>()
    .mockRejectedValueOnce(new Error('请求暂停'))
    .mockResolvedValueOnce(page(3)))
  buffer.prefetch(1)
  await expect(buffer.take(1, new AbortController().signal)).rejects.toThrow('请求暂停')
  buffer.prefetch(1)
  buffer.prefetch(-1)
  expect(load).toHaveBeenCalledTimes(1)
  await expect(buffer.take(1, new AbortController().signal)).resolves.toEqual(page(3))
  expect(load).toHaveBeenCalledTimes(2)
  expect(load.mock.calls.map(([direction]) => direction)).toEqual([1, 1])
  buffer.dispose()
})

it('取消一次翻页等待后，迟到的预取页仍可消费，不重复请求或丢页', async () => {
  const result = deferred<ImagePreviewPage>()
  const { load, buffer } = setup(vi.fn<ImagePreviewSource['load']>().mockReturnValue(result.promise))
  const controller = new AbortController()
  buffer.prefetch(1)
  const take = buffer.take(1, controller.signal)
  controller.abort()
  await expect(take).rejects.toMatchObject({ name: 'AbortError' })
  result.resolve(page(3))
  await expect(buffer.take(1, new AbortController().signal)).resolves.toEqual(page(3))
  expect(load).toHaveBeenCalledTimes(1)
  buffer.dispose()
})

it.each(['buffer', 'source'] as const)('关闭 %s 后中止加载并跳过排队中的反向预取', async (origin) => {
  const result = deferred<ImagePreviewPage>()
  const { source, load, buffer } = setup(vi.fn<ImagePreviewSource['load']>().mockReturnValue(result.promise))
  buffer.prefetch(1)
  buffer.prefetch(-1)
  const take = buffer.take(1, new AbortController().signal)
  const rejection = expect(take).rejects.toMatchObject({ name: 'AbortError' })
  await Promise.resolve()
  if (origin === 'buffer')
    buffer.dispose()
  else
    source.dispose()
  expect(load.mock.calls[0]![1].aborted).toBe(true)
  result.resolve(page(3))
  await rejection
  await Promise.resolve()
  expect(load).toHaveBeenCalledTimes(1)
  expect(buffer.hasMore(1)).toBe(false)
  buffer.dispose()
})

it('已排队的反向预取不会在前一个请求失败后继续调用接口', async () => {
  const result = deferred<ImagePreviewPage>()
  const { load, buffer } = setup(vi.fn<ImagePreviewSource['load']>().mockReturnValue(result.promise))
  buffer.prefetch(1)
  buffer.prefetch(-1)
  const take = buffer.take(-1, new AbortController().signal)
  const rejection = expect(take).rejects.toThrow('预加载已暂停')
  await Promise.resolve()
  result.reject(new Error('请求暂停'))
  await rejection
  expect(load).toHaveBeenCalledTimes(1)
  buffer.dispose()
})
