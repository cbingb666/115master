import type { RecentItem } from '../model'
import { describe, expect, it } from 'vitest'
import { groupRecent, selectRecent } from '../timeline'

const now = new Date(2026, 0, 1, 2, 10)
const today = now.getTime() / 1000
const yesterday = today - 86400
const source: RecentItem[] = [
  { eventId: '5', name: '旅途.mp4', watchedAt: today, seconds: 13, tags: ['1'], starred: true },
  { eventId: '4', name: '旅途.mp4', watchedAt: yesterday, done: true, tags: ['1'] },
  { eventId: '3', name: 'ABC.mov', watchedAt: yesterday, tags: [] },
  { eventId: '2', name: '片尾', watchedAt: yesterday - 86400, seconds: 95, duration: 100, tags: [] },
  { eventId: '1', name: '远山', tags: [], done: false },
]
const options = { ascending: false, status: 'all', keyword: '', tags: [], starred: false } as const

describe('观看时间线', () => {
  it('按本地日历跨年分组，仅同日截断处显示接上页', () => {
    const groups = groupRecent(source, 2, 2, now)
    expect(groups.map(({ title, continued }) => [title, continued])).toEqual([['昨天', true], ['2025年12月30日', false]])
    expect(groupRecent(source, 1, 2, now)[0]).toMatchObject({ title: '今天', continued: false })
    expect(groupRecent(source, 3, 2, now)[0]).toMatchObject({ title: '时间未知', continued: false })
  })
  it('升序保持同秒相对顺序和未知末位', () => {
    expect(selectRecent(source, { ...options, ascending: true }).map(row => row.eventId)).toEqual(['2', '4', '3', '5', '1'])
  })
  it('筛选未看完不包含未知状态，接近结尾不自动算完播', () => {
    expect(selectRecent(source, { ...options, status: 'unfinished' }).map(row => row.eventId)).toEqual(['5', '2', '1'])
    expect(selectRecent(source, { ...options, status: 'finished' }).map(row => row.eventId)).toEqual(['4'])
    expect(selectRecent(source, { ...options, keyword: '  abc ' })).toEqual([source[2]])
    expect(selectRecent(source, { ...options, starred: true, keyword: '旅途', tags: ['1'] })).toEqual([source[0]])
  })
})
