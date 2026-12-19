import type { TaskStatus, UploadTask } from '../queue'
import { describe, expect, it } from 'vitest'
import {
  batchTitle,
  compareCreatedAtDesc,
  compareTimeDesc,
  countUploadTab,
  defaultUploadTab,
  describeBatchStatus,
  formatBatchItemsSummary,
  selectBatchTab,
  summarize,
} from '../presentation'

function makeTask(id: string, status: TaskStatus, overrides: Partial<UploadTask> = {}): UploadTask {
  return {
    id,
    batch: 'batch-1',
    name: `${id}.jpg`,
    path: `${id}.jpg`,
    target: '0',
    size: overrides.directory ? 0 : 100,
    directory: false,
    status,
    completed: status === 'completed' && !overrides.directory ? (overrides.size ?? 100) : 0,
    speed: 0,
    ...overrides,
  }
}

function makeFolderTask(overrides: Partial<UploadTask> & { id: string, status: TaskStatus }): UploadTask {
  return makeTask(overrides.id, overrides.status, {
    batch: 'trip',
    path: `出游/${overrides.id}.jpg`,
    ...overrides,
  })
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
    expect(defaultUploadTab([
      makeFolderTask({ id: 'd1', name: '出游', path: '出游', directory: true, status: 'completed' }),
      makeFolderTask({ id: 'f1', name: '海边.jpg', path: '出游/海边.jpg', status: 'cancelled' }),
    ])).toBe('cancelled')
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

  it('describes whole-batch outcomes accurately for full success, partial failure, full failure, cancellation, folders, and active retries', () => {
    expect(describeBatchStatus([
      makeTask('a', 'completed'),
      makeTask('b', 'completed'),
    ])).toEqual({ label: '已完成', tone: 'success' })

    expect(describeBatchStatus([
      makeTask('a', 'completed'),
      makeTask('b', 'failed'),
    ])).toEqual({ label: '部分失败', tone: 'error', detail: '成功 1 个文件，失败 1 个文件' })

    expect(describeBatchStatus([
      makeTask('a', 'completed'),
      makeTask('b', 'failed'),
      makeTask('c', 'cancelled'),
    ])).toEqual({ label: '部分失败', tone: 'error', detail: '成功 1 个文件，失败 1 个文件，已取消 1 个文件' })

    expect(describeBatchStatus([
      makeTask('a', 'failed'),
      makeTask('b', 'failed'),
    ])).toEqual({ label: '全部失败', tone: 'error', detail: '失败 2 个文件' })

    expect(describeBatchStatus([
      makeTask('dir', 'completed', { name: '相册', path: '相册', directory: true, size: 0, completed: 0 }),
      makeTask('a', 'failed', { path: '相册/a.jpg' }),
      makeTask('b', 'failed', { path: '相册/b.jpg' }),
    ])).toEqual({ label: '全部失败', tone: 'error', detail: '失败 2 个文件' })

    expect(describeBatchStatus([
      makeTask('dir', 'completed', { name: '相册', path: '相册', directory: true, size: 0, completed: 0 }),
      makeTask('a', 'completed', { path: '相册/a.jpg' }),
      makeTask('b', 'failed', { path: '相册/b.jpg' }),
    ])).toEqual({ label: '部分失败', tone: 'error', detail: '成功 1 个文件，失败 1 个文件' })

    expect(describeBatchStatus([
      makeTask('a', 'cancelled'),
      makeTask('b', 'cancelled'),
    ])).toEqual({ label: '已取消', tone: 'neutral' })

    expect(describeBatchStatus([
      makeTask('a', 'completed'),
      makeTask('b', 'cancelled'),
    ])).toEqual({ label: '部分完成', tone: 'neutral', detail: '成功 1 个文件，已取消 1 个文件' })

    expect(describeBatchStatus([
      makeTask('a', 'completed'),
      makeTask('b', 'uploading', { completed: 50 }),
    ])).toEqual({ label: '上传中', tone: 'primary', detail: '已完成 1/2 个文件' })

    expect(describeBatchStatus([
      makeTask('a', 'completed'),
      makeTask('b', 'uploading', { completed: 50 }),
      makeTask('c', 'failed'),
    ])).toEqual({ label: '上传中', tone: 'primary', detail: '已完成 1/3 个文件，失败 1 个文件' })

    expect(describeBatchStatus([
      makeTask('a', 'completed'),
      makeTask('b', 'failed'),
      makeTask('c', 'paused'),
    ])).toEqual({ label: '已暂停', tone: 'neutral', detail: '成功 1 个文件，失败 1 个文件，已暂停 1 个文件' })

    expect(describeBatchStatus([
      makeFolderTask({ id: 'e1', batch: 'empty', name: '空相册', path: '空相册', directory: true, status: 'preparing' }),
      makeFolderTask({ id: 'e2', batch: 'empty', name: '子目录', path: '空相册/子目录', directory: true, status: 'queued' }),
    ])).toEqual({ label: '创建中', tone: 'primary', detail: '已完成 0/2 个文件夹' })
  })
})

describe('folder upload counts and summaries', () => {
  it('counts nested folder uploads by files so created directories do not inflate completed or pending counts', () => {
    const preparing: UploadTask[] = [
      makeFolderTask({ id: 'd1', name: '出游', path: '出游', directory: true, status: 'preparing' }),
      makeFolderTask({ id: 'd2', name: '第二天', path: '出游/第二天', directory: true, status: 'queued' }),
      makeFolderTask({ id: 'f1', name: '海边.jpg', path: '出游/海边.jpg', status: 'queued', size: 200 }),
      makeFolderTask({ id: 'f2', name: '夕阳.jpg', path: '出游/第二天/夕阳.jpg', status: 'queued', size: 200 }),
    ]
    expect(countUploadTab(preparing, 'active')).toBe(2)
    expect(countUploadTab(preparing, 'completed')).toBe(0)
    expect(summarize(preparing)).toMatchObject({
      count: 2,
      completed: 0,
      folderCount: 2,
      completedFolders: 0,
      pending: 2,
      percent: 0,
    })

    const dirsReadyFilesUploading: UploadTask[] = [
      makeFolderTask({ id: 'd1', name: '出游', path: '出游', directory: true, status: 'completed' }),
      makeFolderTask({ id: 'd2', name: '第二天', path: '出游/第二天', directory: true, status: 'completed' }),
      makeFolderTask({ id: 'f1', name: '海边.jpg', path: '出游/海边.jpg', status: 'uploading', size: 200, completed: 100, speed: 50 }),
      makeFolderTask({ id: 'f2', name: '夕阳.jpg', path: '出游/第二天/夕阳.jpg', status: 'queued', size: 200 }),
    ]
    expect(countUploadTab(dirsReadyFilesUploading, 'active')).toBe(2)
    expect(countUploadTab(dirsReadyFilesUploading, 'completed')).toBe(0)
    expect(selectBatchTab(dirsReadyFilesUploading, 'completed')).toEqual({ items: [], count: 0 })
    expect(describeBatchStatus(dirsReadyFilesUploading)).toEqual({
      label: '上传中',
      tone: 'primary',
      detail: '已完成 0/2 个文件',
    })

    const allCompleted: UploadTask[] = [
      makeFolderTask({ id: 'd1', name: '出游', path: '出游', directory: true, status: 'completed' }),
      makeFolderTask({ id: 'd2', name: '第二天', path: '出游/第二天', directory: true, status: 'completed' }),
      makeFolderTask({ id: 'f1', name: '海边.jpg', path: '出游/海边.jpg', status: 'completed', size: 200 }),
      makeFolderTask({ id: 'f2', name: '夕阳.jpg', path: '出游/第二天/夕阳.jpg', status: 'completed', size: 200 }),
    ]
    expect(countUploadTab(allCompleted, 'active')).toBe(0)
    expect(countUploadTab(allCompleted, 'completed')).toBe(2)
    expect(selectBatchTab(allCompleted, 'completed').items).toHaveLength(4)
    expect(formatBatchItemsSummary(selectBatchTab(allCompleted, 'completed').items)).toBe('2 个文件，2 个文件夹')
  })

  it('tracks progress and counts clearly for pure empty folder uploads without 0/0', () => {
    const creating: UploadTask[] = [
      makeFolderTask({ id: 'e1', batch: 'empty', name: '空相册', path: '空相册', directory: true, status: 'completed' }),
      makeFolderTask({ id: 'e2', batch: 'empty', name: '子目录', path: '空相册/子目录', directory: true, status: 'preparing' }),
    ]
    const summary = summarize(creating)
    expect(summary).toMatchObject({
      count: 0,
      completed: 0,
      folderCount: 2,
      completedFolders: 1,
      percent: 50,
      pending: 1,
    })
    expect(describeBatchStatus(creating)).toEqual({
      label: '创建中',
      tone: 'primary',
      detail: '已完成 1/2 个文件夹',
    })
    expect(countUploadTab(creating, 'active')).toBe(1)
    expect(countUploadTab(creating, 'completed')).toBe(1)

    const done = creating.map(task => ({ ...task, status: 'completed' as const }))
    expect(summarize(done).percent).toBe(100)
    expect(countUploadTab(done, 'completed')).toBe(2)
    expect(formatBatchItemsSummary(done)).toBe('2 个文件夹')
  })

  it('keeps directory failures visible and actionable without showing premature completed records', () => {
    const dirFailed: UploadTask[] = [
      makeFolderTask({ id: 'd1', name: '出游', path: '出游', directory: true, status: 'failed', error: '创建失败' }),
      makeFolderTask({ id: 'f1', name: '海边.jpg', path: '出游/海边.jpg', status: 'queued', size: 200 }),
    ]
    expect(countUploadTab(dirFailed, 'failed')).toBe(1)
    expect(selectBatchTab(dirFailed, 'failed').items.map(item => item.id)).toEqual(['d1'])
    expect(describeBatchStatus(dirFailed)).toEqual({
      label: '上传中',
      tone: 'primary',
      detail: '已完成 0/1 个文件，失败 1 个文件夹',
    })

    const filesFailedAfterDirCreated: UploadTask[] = [
      makeFolderTask({ id: 'd1', name: '出游', path: '出游', directory: true, status: 'completed' }),
      makeFolderTask({ id: 'f1', name: '海边.jpg', path: '出游/海边.jpg', status: 'failed', size: 200 }),
    ]
    expect(countUploadTab(filesFailedAfterDirCreated, 'completed')).toBe(0)
    expect(countUploadTab(filesFailedAfterDirCreated, 'failed')).toBe(1)
  })
})
