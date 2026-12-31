// @vitest-environment jsdom
import type { MediaVersionGroup } from '@115master/media-library'
import { createFileUid, createSourceId } from '@115master/file-index'
import { buildMediaRecordFromResult } from '@115master/media-library'
import { afterEach, expect, it, vi } from 'vitest'
import { lookupJavDetailSource } from '@/adapters/movieSource/service'
import { createJavDbRatingRepair } from '../javDbRating'

vi.mock('@/adapters/movieSource/service', () => ({ lookupJavDetailSource: vi.fn() }))

const sourceId = createSourceId('local', 'test')
const fileUid = createFileUid(sourceId, '1')
const fileName = 'TST-123.mp4'
const result = {
  provider: { id: 'JavDB', name: 'JavDB' } as const,
  sources: ['JavDB'],
  movie: { title: '示例', uniqueIds: [{ type: 'jav', value: 'TST-123' }] },
}
const record = buildMediaRecordFromResult({
  fileName,
  fileUid,
  parsedIdentity: { category: 'jav_code', javCode: 'TST-123', qualityTags: [], confidence: 'high' },
}, result, 1)
delete record.javDbRatingChecked

function setup() {
  const group: MediaVersionGroup = {
    record,
    mediaKey: record.mediaKey,
    versions: [{ fileName, fileUid, sourceId, matchedSource: 'JavDB', presence: 'present', qualityTags: [], sizeBytes: 1 }],
    presentCount: 1,
    totalCount: 1,
  }
  const store = { getVersionGroups: vi.fn(async () => [group]), completeJavDbRating: vi.fn(async () => true) }
  const controller = new AbortController()
  const repair = createJavDbRatingRepair(store, sourceId)
  const run = () => repair.run(record, controller.signal)
  return { run, controller, repair, store, group }
}

afterEach(() => {
  vi.useRealTimers()
  vi.resetAllMocks()
})

it('coalesces concurrent lookups and leaves a failed match eligible on a later visit', async () => {
  vi.useFakeTimers()
  const { run, store } = setup()
  vi.mocked(lookupJavDetailSource).mockRejectedValueOnce(new Error('network')).mockResolvedValue(result)
  await Promise.all([run(), run()])
  await run()
  expect(lookupJavDetailSource).toHaveBeenCalledOnce()
  expect(store.completeJavDbRating).not.toHaveBeenCalled()
  vi.advanceTimersByTime(61_000)
  expect(await run()).toBe(true)
  expect(store.completeJavDbRating).toHaveBeenCalledOnce()
  expect(lookupJavDetailSource).toHaveBeenCalledWith('JavDB', 'TST-123', 2, expect.any(AbortSignal))
})

it.each(['leave', 'dispose'])('does not write after %s', async (reason) => {
  const { run, controller, repair, store } = setup()
  vi.mocked(lookupJavDetailSource).mockImplementationOnce(async () => {
    if (reason === 'leave')
      controller.abort()
    else
      repair.dispose()
    return result
  })
  expect(await run()).toBe(false)
  expect(store.completeJavDbRating).not.toHaveBeenCalled()
})

it('checks the latest match again after another tab completes or changes the source', async () => {
  const { run, group } = setup()
  group.record = { ...record, javDbRatingChecked: true }
  await run()
  group.record = { ...record, primaryRating: 8.1 }
  await run()
  group.record = record
  group.versions[0]!.matchedSource = 'NFO'
  await run()
  expect(lookupJavDetailSource).not.toHaveBeenCalled()
})
