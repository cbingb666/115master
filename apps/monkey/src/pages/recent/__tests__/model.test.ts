import type { RecentItem } from '../model'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { canDeleteRecent, fetchRecentPage, mergeRecent, RecentError } from '../model'

vi.mock('@/utils/drive115Instance', async () => {
  const { Crypto115, Drive115 } = await import('@115master/drive115')
  const { FetchRequest } = await import('@115master/shared')
  const request = new FetchRequest()
  return { drive115: new Drive115({ fetchRequest: request, proApiRequest: request, crypto115: new Crypto115() }) }
})

const http = vi.fn<typeof fetch>()
const signal = new AbortController().signal
const candidateEvent = {
  id: '9007199254740995',
  type: 3,
  aid: 1,
  share_id: '0',
  file_name: '海岸.mp4',
  file_id: '9007199254740993',
  pick_code: 'mock-coast',
  update_time: '1700000000',
  current_time: '12',
  play_long: 320,
  played_end: 0,
  thumb: '/covers/coast.jpg',
  star: 1,
  labels: ['旅行'],
}

function page(list: unknown[], total: number | string = list.length) {
  http.mockResolvedValueOnce(Response.json({ state: true, data: { list, total } }))
  return fetchRecentPage(0, 20, signal)
}

describe('fetchRecentPage', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', http.mockReset())
  })
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('只用有效文件哈希复用视频封面缓存，缺失时不补查文件', async () => {
    const sha1 = 'ABCDE'.repeat(8)
    const { items } = await page([
      { ...candidateEvent, hash: sha1 },
      { ...candidateEvent, id: 2, sha1 },
      { ...candidateEvent, id: 3, hash: 'invalid' },
      { ...candidateEvent, id: 4, availability_state: 1, hash: sha1 },
    ])
    expect(items.map(item => item.sha1)).toEqual([sha1, sha1, undefined, undefined])
    expect(http).toHaveBeenCalledOnce()
  })

  it('只读取历史自带的正整数字节数，不补查文件或透露受限项大小', async () => {
    const { items } = await page([
      { ...candidateEvent, file_size: '1610612736', size: 1 },
      { ...candidateEvent, file_size: 8192 },
      { ...candidateEvent, size: '4096' },
      { ...candidateEvent, size: 2048 },
      { ...candidateEvent, size: '2 MB' },
      { ...candidateEvent, file_size: 2048, availability_state: 3 },
      { ...candidateEvent, size: 4096, file_id: undefined, pick_code: undefined },
      ...[undefined, '0', -1, 1.2, '1e3', '9007199254740992'].map(file_size => ({ ...candidateEvent, file_size })),
    ])
    expect(items.slice(0, 4).map(item => item.fileSize)).toEqual([1610612736, 8192, 4096, 2048])
    expect(items.slice(4).every(item => item.fileSize === undefined)).toBe(true)
    expect(http).toHaveBeenCalledOnce()
  })

  it('keeps the raw offset count but only shows personal video events, without further requests', async () => {
    const result = await page([
      { type: 4 },
      { ...candidateEvent, aid: 2 },
      { ...candidateEvent, share_id: '9' },
      { ...candidateEvent, hidden: 1 },
      candidateEvent,
    ], '42')
    expect(result).toEqual({
      total: 42,
      rawCount: 5,
      hidden: new Set(['event:9007199254740995', 'file:9007199254740993', 'code:mock-coast']),
      items: [{
        eventId: '9007199254740995',
        fid: '9007199254740993',
        pickCode: 'mock-coast',
        name: '海岸.mp4',
        watchedAt: 1700000000,
        seconds: 12,
        duration: 320,
        done: false,
        cover: '/covers/coast.jpg',
        starred: true,
        tags: ['旅行'],
      }],
    })
    expect(http).toHaveBeenCalledOnce()
    expect(http).toHaveBeenCalledWith('https://webapi.115.com/history/list?type=3&offset=0&limit=20', expect.objectContaining({ method: 'GET', signal }))
  })

  it('keeps explicit zero and completion distinct from unknown progress and never uses unrelated times', async () => {
    const { items } = await page([
      { ...candidateEvent, id: 1, current_time: 0, played_end: undefined, play_long: 0 },
      { ...candidateEvent, id: 2, current_time: null, played_end: '1', file_id: undefined },
      { ...candidateEvent, id: 3, current_time: '', play_long: -1, played_end: 2, update_time: undefined, add_time: 1700000001, time: 43, pick_code: undefined },
      { ...candidateEvent, id: 4, current_time: 400, update_time: 1700000000000, thumb: 'javascript:void(0)' },
    ])
    expect(items[0].seconds).toBe(0)
    expect(items[0].done).toBeUndefined()
    expect(items[0].duration).toBeUndefined()
    expect(items[1].fid).toBeUndefined()
    expect(items[1].seconds).toBeUndefined()
    expect(items[1].done).toBe(true)
    expect(items[2]).toEqual({
      eventId: '3',
      fid: candidateEvent.file_id,
      name: candidateEvent.file_name,
      cover: candidateEvent.thumb,
      starred: true,
      tags: ['旅行'],
    })
    expect(items[3].watchedAt).toBeUndefined()
    expect(items[3].seconds).toBeUndefined()
    expect(items[3].cover).toBeUndefined()
  })

  it('does not use the event ID as a file ID or guess by filename', async () => {
    const { items } = await page([{ ...candidateEvent, pick_code: undefined, file_id: undefined }])
    expect(items[0]).toMatchObject({ eventId: candidateEvent.id, blocked: 'unlinked' })
    expect(items[0].fid).toBeUndefined()
    expect(items[0].cover).toBeUndefined()
  })

  it('distinguishes an opaque event key from a numeric file ID, even with missing or malformed optional fields', async () => {
    const { items } = await page([{ ...candidateEvent, id: 'view-1', file_id: 99, pick_code: '../../bad', labels: null, star: '0' }])
    expect(items[0]).toMatchObject({ eventId: 'view-1', fid: '99', starred: false, tags: [] })
    expect(items[0].pickCode).toBeUndefined()
  })

  it.each([[1, 'trash'], ['2', 'deleted'], [3, 'denied']] as const)('redacts unavailable files with state %s', async (availability_state, blocked) => {
    const { items } = await page([{ ...candidateEvent, score: 5, availability_state }])
    expect(items[0]).toMatchObject({ name: '视频文件', blocked, tags: [] })
    expect(items[0].cover).toBeUndefined()
    expect(items[0].seconds).toBeUndefined()
    expect(items[0].starred).toBeUndefined()
    expect(items[0].score).toBeUndefined()
  })

  it('parses integer and string file scores while omitting absent scores', async () => {
    const { items } = await page([
      { ...candidateEvent, id: '1', score: 4 },
      { ...candidateEvent, id: '2', score: '5' },
      { ...candidateEvent, id: '3', score: 0 },
      { ...candidateEvent, id: '4' },
    ])
    expect(items.map(item => item.score)).toEqual([4, 5, 0, undefined])
  })

  it('only reports an empty history for an explicit successful empty list', async () => {
    expect(await page([], '0')).toEqual({ items: [], total: 0, rawCount: 0, hidden: new Set() })
  })

  it.each([
    [{ hidden: 1, list: [candidateEvent], total: 1 }, 'hidden'],
    [{ enabled: '0' }, 'disabled'],
    [{ enabled: 0, list: null, total: null }, 'disabled'],
    [{ enabled: null, list: [], total: 0 }, 'hidden'],
    [{ hidden: 'unknown', list: [candidateEvent], total: 1 }, 'hidden'],
    [{ total: 0 }, 'invalid'],
    [{ list: [] }, 'invalid'],
    [{ list: {}, total: 0 }, 'invalid'],
    [{ list: [], total: '' }, 'invalid'],
    [{ list: [], total: -1 }, 'invalid'],
    [{ list: [candidateEvent], total: 0 }, 'invalid'],
  ])('handles privacy or malformed data %o as %s', async (data, kind) => {
    http.mockResolvedValueOnce(Response.json({ state: true, data }))
    await expect(fetchRecentPage(0, 20, signal)).rejects.toMatchObject({ kind })
    expect(http).toHaveBeenCalledOnce()
  })

  it.each([
    null,
    {},
    { ...candidateEvent, id: undefined },
    { ...candidateEvent, id: 2 ** 53 },
    { ...candidateEvent, aid: undefined },
    { ...candidateEvent, share_id: undefined },
    { ...candidateEvent, availability_state: 99 },
  ])('rejects an unrecognised video event %o', async (raw) => {
    await expect(page([raw])).rejects.toMatchObject({ kind: 'invalid' })
  })

  it.each([
    [() => Response.json({ state: false, errNo: 990001, data: [] }), 'expired'],
    [() => Response.json({ state: false, errNo: 911 }), 'limited'],
    [() => Response.json({ state: false, errNo: 590075 }), 'limited'],
    [() => Response.json({ state: false, code: 403, data: { list: [], total: 0 } }), 'denied'],
    [() => Response.json({ state: false, data: { list: [], total: 0 } }), 'invalid'],
    [() => new Response('', { status: 403 }), 'denied'],
    [() => new Response('', { status: 502 }), 'network'],
    [() => new Response('<html>broken</html>'), 'invalid'],
    [() => Response.json({ state: '0', data: { list: [candidateEvent], total: 1 } }), 'invalid'],
  ] as const)('classifies %s as %s without returning raw data', async (response, kind) => {
    http.mockResolvedValueOnce(response())
    const failure = fetchRecentPage(0, 20, signal)
    await expect(failure).rejects.toBeInstanceOf(RecentError)
    await expect(failure).rejects.toMatchObject({ kind })
  })

  it('rounds Retry-After up to whole seconds', async () => {
    http.mockResolvedValueOnce(new Response('', { status: 429, headers: { 'Retry-After': '2.5' } }))
    await expect(fetchRecentPage(0, 20, signal)).rejects.toMatchObject({ kind: 'limited', retryAfter: 3 })
  })

  it('discards late pages after cancellation', async () => {
    const controller = new AbortController()
    http.mockResolvedValueOnce(Response.json({ state: true, data: { list: [candidateEvent], total: 1 } }))
    const pending = fetchRecentPage(0, 20, controller.signal)
    controller.abort()
    await expect(pending).rejects.toBe(controller.signal.reason)
  })
})

function item(eventId: string, fields: Partial<RecentItem>): RecentItem {
  return { eventId, name: '同名.mp4', tags: [], ...fields }
}

describe('mergeRecent', () => {
  it('keeps server order for ties, separates same-name copies and places unknown times last', () => {
    const a = item('30', { fid: '40', watchedAt: 12 })
    const b = item('40', { fid: '30', watchedAt: 12 })
    const c = item('50', { fid: '50' })
    const d = item('60', { fid: '60' })
    expect(mergeRecent([c, a], [d, b])).toEqual([a, b, c, d])
  })

  it('accepts a newer rewind across overlapping pages and remains stable on repeats', () => {
    const a = item('1', { fid: '10', watchedAt: 10, seconds: 250, done: true })
    const b = item('2', { fid: '20', watchedAt: 8 })
    const inserted = item('3', { fid: '30', watchedAt: 11 })
    const replay = item('4', { fid: '10', watchedAt: 12, seconds: 7, name: '新名称.mp4' })
    const merged = mergeRecent([a, b], [b, inserted, replay, a])
    expect(merged).toEqual([replay, inserted, b])
    expect(mergeRecent(merged, [b, inserted, replay, a])).toEqual(merged)
    expect(a.seconds).toBe(250)
  })

  it('uses event IDs even without a file link and accepts updates of the same event', () => {
    const a = item('1', { blocked: 'unlinked' })
    const b = item('2', { blocked: 'unlinked' })
    const c = item('1', { fid: '2', watchedAt: 9 })
    expect(mergeRecent([a, b], [a, b, c])).toEqual([c, b])
    const linked = item('1', { fid: '2' })
    expect(mergeRecent([a], [linked])).toEqual([linked])
  })

  it('can fill a missing file ID from the same code without restoring stale progress', () => {
    const current = item('1', { pickCode: 'alpha', watchedAt: 3 })
    const older = item('2', { pickCode: 'alpha', fid: '10', watchedAt: 2, seconds: 250 })
    const expected = { ...current, fid: '10', unverifiedFile: true }
    expect(canDeleteRecent(mergeRecent([current], [older])[0]!)).toBe(false)
    expect(mergeRecent([current], [older])).toEqual([expected])
    expect(mergeRecent([older], [current])).toEqual([expected])
    expect(current.fid).toBeUndefined()
  })

  it('reconciles an old alias without collapsing distinct file IDs when a code is reused', () => {
    const first = item('1', { pickCode: 'old', watchedAt: 1 })
    const linked = item('2', { pickCode: 'old', fid: '10', watchedAt: 2 })
    const renamed = item('3', { pickCode: 'new', fid: '10', watchedAt: 3 })
    const reused = item('4', { pickCode: 'new', fid: '20', watchedAt: 4 })
    expect(mergeRecent([first], [renamed, linked])).toEqual([renamed])
    expect(mergeRecent([renamed], [reused])).toEqual([reused, renamed])
    const ambiguous = item('5', { pickCode: 'new', watchedAt: 5, cover: '/covers/movie.jpg', fileSize: 1024 })
    const result = mergeRecent([renamed, reused], [ambiguous])
    expect(result[0]).toMatchObject({ eventId: '5', blocked: 'unlinked' })
    expect(result[0].cover).toBeUndefined()
    expect(result[0].fileSize).toBeUndefined()
    expect(result[0].fid).toBeUndefined()
  })

  it.each(['1', '2'])('keeps a same-second denial for the same file or event %s', (eventId) => {
    const visible = item('1', { fid: '10', watchedAt: 12, cover: '/covers/movie.jpg' })
    const blocked = item(eventId, { fid: '10', watchedAt: 12, name: '视频文件', blocked: 'denied' })
    expect(mergeRecent([visible], [blocked])).toEqual([blocked])
    expect(mergeRecent([blocked], [visible])).toEqual([blocked])
  })
})
