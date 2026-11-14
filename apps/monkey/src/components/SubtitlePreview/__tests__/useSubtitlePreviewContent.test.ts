import type { SubtitlePreviewLoader } from '../types'
import { describe, expect, it, vi } from 'vitest'
import { effectScope, nextTick, shallowRef } from 'vue'
import { useSubtitlePreviewContent } from '../useSubtitlePreviewContent'

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: Error) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

function setup(load: SubtitlePreviewLoader) {
  const item = shallowRef({ id: 'first', label: '第一份字幕', format: 'srt' })
  const scope = effectScope()
  const content = scope.run(() => useSubtitlePreviewContent(item, () => load))!
  return { item, scope, content }
}

describe('字幕预览读取', () => {
  it('切换字幕时立即清除损坏状态，并按新正文重新检查', async () => {
    const pending = deferred<Blob>()
    const { content, item, scope } = setup(id => id === 'first'
      ? Promise.resolve(new Blob(['1\n00:00:01,000 --> 00:00:04,000\n虚构�对白']))
      : pending.promise)
    await vi.waitFor(() => expect(content.textIntegrity.value).toEqual({ kind: 'replacement-characters', count: 1 }))
    item.value = { id: 'second', label: '完整字幕', format: 'srt' }
    await nextTick()
    expect(content.textIntegrity.value).toBeUndefined()
    pending.resolve(new Blob(['1\n00:00:01,000 --> 00:00:04,000\n完整对白']))
    await vi.waitFor(() => expect(content.textIntegrity.value).toEqual({ kind: 'no-replacements' }))
    expect(content.text.value).toContain('完整对白')
    scope.stop()
  })

  it('解码非 UTF-8 字幕供阅读，并保留原始下载字节', async () => {
    const bytes = new Uint8Array([0xFF, 0xFE, 0x2D, 0x4E, 0x87, 0x65])
    const { content, scope } = setup(async () => new Blob([bytes]))
    await vi.waitFor(() => expect(content.text.value).toBe('中文'))
    expect(new Uint8Array(await content.blob.value!.arrayBuffer())).toEqual(bytes)
    expect(content.loading.value).toBe(false)
    scope.stop()
  })

  it('切换后忽略旧请求的完成与失败，并取消旧请求', async () => {
    const first = deferred<Blob>()
    const second = deferred<Blob>()
    const signals: AbortSignal[] = []
    const { content, item, scope } = setup((id, signal) => {
      signals.push(signal)
      return id === 'first' ? first.promise : second.promise
    })
    item.value = { id: 'second', label: '第二份字幕', format: 'vtt' }
    await nextTick()
    expect(signals[0].aborted).toBe(true)
    second.resolve(new Blob(['第二份正文']))
    await vi.waitFor(() => expect(content.text.value).toBe('第二份正文'))
    first.reject(new Error('旧请求失败'))
    await nextTick()
    expect(content.text.value).toBe('第二份正文')
    expect(content.error.value).toBeUndefined()
    expect(content.loading.value).toBe(false)
    scope.stop()
    expect(signals[1].aborted).toBe(true)
  })

  it('切换期间清除上份正文；失败后可重试当前字幕', async () => {
    const load = vi.fn<SubtitlePreviewLoader>()
      .mockResolvedValueOnce(new Blob(['旧正文']))
      .mockRejectedValueOnce(new Error('网络不可用'))
      .mockResolvedValueOnce(new Blob(['新正文']))
    const { content, item, scope } = setup(load)
    await vi.waitFor(() => expect(content.text.value).toBe('旧正文'))
    item.value = { id: 'second', label: '第二份字幕', format: 'srt' }
    await nextTick()
    expect(content.text.value).toBe('')
    expect(content.blob.value).toBeUndefined()
    await vi.waitFor(() => expect(content.error.value).toBe('字幕加载失败，请重试'))
    await content.reload()
    expect(content.text.value).toBe('新正文')
    expect(content.error.value).toBeUndefined()
    expect(load.mock.calls.map(([id]) => id)).toEqual(['first', 'second', 'second'])
    scope.stop()
  })

  it('限制过大的字幕文件，关闭后不再更新内容', async () => {
    const { content, scope } = setup(async () => new Blob([new Uint8Array(10 * 1024 * 1024 + 1)]))
    await vi.waitFor(() => expect(content.error.value).toBe('字幕文件超过 10 MB，请下载后查看'))
    expect(content.blob.value?.size).toBe(10 * 1024 * 1024 + 1)
    scope.stop()
    const pending = deferred<Blob>()
    const closed = setup(() => pending.promise)
    closed.scope.stop()
    pending.resolve(new Blob(['关闭后的内容']))
    await nextTick()
    expect(closed.content.text.value).toBe('')
  })
})
