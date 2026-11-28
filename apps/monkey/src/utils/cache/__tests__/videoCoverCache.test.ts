import { CacheCore } from '@115master/shared'
import { expect, it, vi } from 'vitest'
import { videoCoverCache } from '../videoCoverCache'

function deferred() {
  let resolve = () => {}
  const promise = new Promise<void>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

it('等待已开始的配额重试，清理完成后才接收新封面写入', async () => {
  const started = deferred()
  const retry = deferred()
  const operations: string[] = []
  vi.spyOn(CacheCore.prototype, 'set')
    .mockImplementationOnce(async function (this: CacheCore<unknown>, key, value) {
      started.resolve()
      await retry.promise
      await this.set(key, value)
    })
    .mockImplementation(async (key) => {
      operations.push(key)
    })
  vi.spyOn(CacheCore.prototype, 'clear').mockImplementation(async () => {
    operations.push('clear')
  })
  const cover = { blob: new Blob(['cover']), width: 640, height: 360, frameTime: 24, seekTime: 24 }

  try {
    const existingWrite = videoCoverCache.set('existing', cover)
    await started.promise
    const clear = videoCoverCache.clear()
    const laterWrite = videoCoverCache.set('later', cover)
    retry.resolve()
    await Promise.all([existingWrite, clear, laterWrite])
    expect(operations).toEqual(['existing', 'clear', 'later'])
  }
  finally {
    vi.restoreAllMocks()
  }
})
