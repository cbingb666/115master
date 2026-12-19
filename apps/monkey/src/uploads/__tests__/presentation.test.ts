import type { TaskStatus, UploadTask } from '../queue'
import { describe, expect, it } from 'vitest'
import { batchTitle, compareCreatedAtDesc, compareTimeDesc, defaultUploadTab, describeBatchStatus, summarize } from '../presentation'

function makeTask(id: string, status: TaskStatus, overrides: Partial<UploadTask> = {}): UploadTask {
  return {
    id,
    batch: 'batch-1',
    name: `${id}.jpg`,
    path: `${id}.jpg`,
    target: '0',
    size: 100,
    directory: false,
    status,
    completed: status === 'completed' ? 100 : 0,
    speed: 0,
    ...overrides,
  }
}

describe('compareTimeDesc', () => {
  it('orders newer finite timestamps ahead of older ones', () => {
    expect(compareTimeDesc(2000, 1000)).toBeLessThan(0)
    expect(compareTimeDesc(1000, 2000)).toBeGreaterThan(0)
    expect(compareTimeDesc(1000, 1000)).toBe(0)
  })

  it('treats 0 as a valid timestamp ahead of missing or non-finite values', () => {
    expect(compareTimeDesc(0, undefined)).toBeLessThan(0)
    expect(compareTimeDesc(undefined, 0)).toBeGreaterThan(0)
    expect(compareTimeDesc(0, Number.NaN)).toBeLessThan(0)
    expect(compareTimeDesc(0, Number.POSITIVE_INFINITY)).toBeLessThan(0)
  })

  it('never returns NaN for missing or non-finite timestamps', () => {
    expect(compareTimeDesc(undefined, undefined)).toBe(0)
    expect(compareTimeDesc(Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY)).toBe(0)
    expect(compareTimeDesc(Number.NEGATIVE_INFINITY, Number.POSITIVE_INFINITY)).toBe(0)
    expect(compareTimeDesc(Number.NaN, Number.NaN)).toBe(0)
  })
})

describe('compareCreatedAtDesc', () => {
  it('sorts timestamped records newest-first, tie-breaks by reverse order, and puts legacy records last', () => {
    const records = [
      { id: 'legacy-old', createdAt: undefined, order: 0 },
      { id: 'legacy-new', createdAt: undefined, order: 1 },
      { id: 'epoch-zero', createdAt: 0, order: 2 },
      { id: 't1-first', createdAt: 1000, order: 3 },
      { id: 't1-second', createdAt: 1000, order: 4 },
      { id: 't2', createdAt: 2000, order: 5 },
    ]

    expect([...records].sort(compareCreatedAtDesc).map(item => item.id)).toEqual([
      't2',
      't1-second',
      't1-first',
      'epoch-zero',
      'legacy-new',
      'legacy-old',
    ])
  })
})

describe('summarize, defaultUploadTab, batchTitle, and describeBatchStatus', () => {
  it('tracks failed count alongside pending and completed counts', () => {
    const summary = summarize([
      makeTask('done', 'completed'),
      makeTask('bad', 'failed'),
      makeTask('run', 'uploading', { completed: 50, speed: 20 }),
    ])
    expect(summary.completed).toBe(1)
    expect(summary.failed).toBe(1)
    expect(summary.pending).toBe(1)
    expect(summary.issues).toBe(1)
  })

  it('prioritizes active tasks, then failed tasks ahead of completed and cancelled tasks', () => {
    expect(defaultUploadTab([])).toBe('active')
    expect(defaultUploadTab([makeTask('done', 'completed'), makeTask('bad', 'failed')])).toBe('failed')
    expect(defaultUploadTab([makeTask('done', 'completed'), makeTask('bad', 'failed'), makeTask('run', 'uploading')])).toBe('active')
    expect(defaultUploadTab([makeTask('paused', 'paused'), makeTask('bad', 'failed')])).toBe('failed')
    expect(defaultUploadTab([makeTask('paused', 'paused'), makeTask('done', 'completed')])).toBe('active')
    expect(defaultUploadTab([makeTask('done', 'completed'), makeTask('cancel', 'cancelled')])).toBe('completed')
    expect(defaultUploadTab([makeTask('cancel', 'cancelled')])).toBe('cancelled')
  })

  it('derives category-scoped titles from the visible items', () => {
    expect(batchTitle([makeTask('a', 'failed', { name: '[fail]车票.jpg', path: '[fail]车票.jpg' })])).toBe('[fail]车票.jpg')
    expect(batchTitle([
      makeTask('a', 'completed', { name: '夕阳.jpg', path: '夕阳.jpg' }),
      makeTask('b', 'completed', { name: '[fail]车票.jpg', path: '[fail]车票.jpg' }),
    ])).toBe('夕阳.jpg 等 2 项')
    expect(batchTitle([
      makeTask('a', 'failed', { name: '[fail]车票.jpg', path: '相册/[fail]车票.jpg' }),
      makeTask('b', 'failed', { name: '[fail]发票.jpg', path: '相册/[fail]发票.jpg' }),
    ])).toBe('相册')
  })

  it('describes whole-batch outcomes accurately for full success, partial failure, full failure, cancellation, and active retries', () => {
    expect(describeBatchStatus([
      makeTask('a', 'completed'),
      makeTask('b', 'completed'),
    ])).toEqual({ label: '已完成', tone: 'success' })

    expect(describeBatchStatus([
      makeTask('a', 'completed'),
      makeTask('b', 'failed'),
    ])).toEqual({ label: '部分失败', tone: 'error', detail: '成功 1 项，失败 1 项' })

    expect(describeBatchStatus([
      makeTask('a', 'completed'),
      makeTask('b', 'failed'),
      makeTask('c', 'cancelled'),
    ])).toEqual({ label: '部分失败', tone: 'error', detail: '成功 1 项，失败 1 项，已取消 1 项' })

    expect(describeBatchStatus([
      makeTask('a', 'failed'),
      makeTask('b', 'failed'),
    ])).toEqual({ label: '全部失败', tone: 'error', detail: '失败 2 项' })

    expect(describeBatchStatus([
      makeTask('dir', 'completed', { name: '相册', path: '相册', directory: true, size: 0, completed: 0 }),
      makeTask('a', 'failed', { path: '相册/a.jpg' }),
      makeTask('b', 'failed', { path: '相册/b.jpg' }),
    ])).toEqual({ label: '全部失败', tone: 'error', detail: '失败 2 项' })

    expect(describeBatchStatus([
      makeTask('a', 'cancelled'),
      makeTask('b', 'cancelled'),
    ])).toEqual({ label: '已取消', tone: 'neutral' })

    expect(describeBatchStatus([
      makeTask('a', 'completed'),
      makeTask('b', 'cancelled'),
    ])).toEqual({ label: '部分完成', tone: 'neutral', detail: '成功 1 项，已取消 1 项' })

    expect(describeBatchStatus([
      makeTask('a', 'completed'),
      makeTask('b', 'uploading', { completed: 50 }),
    ])).toEqual({ label: '上传中', tone: 'primary', detail: '已完成 1/2' })

    expect(describeBatchStatus([
      makeTask('a', 'completed'),
      makeTask('b', 'uploading', { completed: 50 }),
      makeTask('c', 'failed'),
    ])).toEqual({ label: '上传中', tone: 'primary', detail: '已完成 1/3，失败 1 项' })

    expect(describeBatchStatus([
      makeTask('a', 'completed'),
      makeTask('b', 'failed'),
      makeTask('c', 'paused'),
    ])).toEqual({ label: '已暂停', tone: 'neutral', detail: '成功 1 项，失败 1 项，已暂停 1 项' })
  })
})
