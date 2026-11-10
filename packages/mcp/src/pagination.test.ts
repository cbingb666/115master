import { expect, it } from 'vitest'
import { paginationFor } from './pagination.ts'

it('keeps search completion uncertain after a short page and advances by actual length', () => {
  const result = { state: true, offset: 20, count: 21, data: [{ fid: '1' }, { fid: '2' }] }
  expect(paginationFor('files_search', { offset: 20, limit: 115 }, result)).toMatchObject({
    mode: 'offset',
    next: { offset: 22, limit: 115 },
    hasMore: null,
    truncated: false,
  })
})

it('reduces the next limit near the search window and flags the window end', () => {
  expect(paginationFor('files_search', { offset: 9997, limit: 3 }, { state: true, offset: 9997, count: 12, data: [{}] })).toMatchObject({
    next: { offset: 9998, limit: 2 },
  })
  expect(paginationFor('files_search', { offset: 9998, limit: 2 }, { state: true, offset: 9998, count: 12, data: [{}, {}] })).toMatchObject({
    next: null,
    hasMore: null,
    truncated: true,
    reason: expect.any(String),
  })
})

it('does not offer a next offset after a response rewinds the search', () => {
  expect(paginationFor('files_search', { offset: 10 }, { state: true, offset: 0, count: 10, data: [{}] })).toMatchObject({
    mode: 'offset',
    next: null,
    hasMore: null,
    truncated: true,
    reason: expect.any(String),
  })
})

it('uses explicit totals and cursors when the service provides them', () => {
  expect(paginationFor('labels_list', {}, { state: true, data: { total: 1, list: [{}] } })).toMatchObject({
    mode: 'offset',
    next: null,
    hasMore: false,
    truncated: false,
  })
  expect(paginationFor('offline_tasks', {}, { state: true, page: 1, page_count: 2 })).toMatchObject({
    mode: 'page',
    next: { page: 2 },
    hasMore: true,
    truncated: false,
  })
  expect(paginationFor('archive_list', { next_marker: 'previous' }, { state: true, data: { has_file: 'true', next_marker: 'next' } })).toMatchObject({
    mode: 'cursor',
    next: { next_marker: 'next' },
    hasMore: true,
    truncated: false,
  })
  expect(paginationFor('archive_list', { next_marker: 'same' }, { state: true, data: { has_file: 'true', next_marker: 'same' } })).toMatchObject({
    mode: 'cursor',
    next: null,
    hasMore: true,
    truncated: true,
  })
})

it('requires a matching offset to confirm the end of a noninitial search', () => {
  const input = { offset: 20, limit: 10 }
  const result = { state: true, count: 19, data: [] }
  expect(paginationFor('files_search', input, result)).toMatchObject({
    next: null,
    hasMore: null,
    truncated: false,
  })
  expect(paginationFor('files_search', input, { ...result, offset: 20 })).toMatchObject({
    next: null,
    hasMore: false,
    truncated: false,
  })
  expect(paginationFor('files_search', {}, { ...result, count: 0 })).toMatchObject({
    next: null,
    hasMore: false,
    truncated: false,
  })
})

it('offers a new archive cursor without claiming more items when the flag is missing', () => {
  expect(paginationFor('archive_list', { next_marker: 'previous' }, { state: true, data: { next_marker: 'next' } })).toMatchObject({
    mode: 'cursor',
    next: { next_marker: 'next' },
    hasMore: null,
    truncated: false,
  })
})
