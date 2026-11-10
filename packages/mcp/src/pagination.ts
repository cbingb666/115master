import { defaultPageLimit, searchWindow } from './tools/schemas.ts'

type NextPage = { offset: number, limit?: number } | { page: number } | { next_marker: string }

export interface PaginationMetadata {
  mode: 'offset' | 'page' | 'cursor'
  next: NextPage | null
  hasMore: boolean | null
  truncated: boolean
  reason?: string
}

const offsetTools = new Set([
  'files_list',
  'files_list_web',
  'files_list_natural',
  'files_search',
  'trash_list',
  'video_playlist',
  'images_list',
  'images_list_pro',
  'shortcuts_list',
  'files_move_targets',
  'labels_list',
  'labels_search',
  'labels_files',
])

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

function integer(value: unknown) {
  const parsed = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value
  return typeof parsed === 'number' && Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : undefined
}

function page(mode: PaginationMetadata['mode'], next: NextPage | null, hasMore: boolean | null, reason?: string): PaginationMetadata {
  return { mode, next, hasMore, truncated: reason !== undefined, ...(reason === undefined ? {} : { reason }) }
}

export function paginationFor(toolName: string, input: unknown, result: unknown): PaginationMetadata | undefined {
  const params = record(input)
  const response = record(result)
  if (response.state === false)
    return undefined
  const data = record(response.data)

  if (toolName === 'archive_list') {
    const more = data.has_file
    if (more === 'false' || more === false)
      return page('cursor', null, false)
    const hasMore = more === 'true' || more === true ? true : null
    const marker = data.next_marker
    if (typeof marker === 'string' && marker && marker !== params.next_marker)
      return page('cursor', { next_marker: marker }, hasMore)
    if (hasMore || (marker && marker === params.next_marker))
      return page('cursor', null, hasMore, 'The archive did not return a new cursor.')
    return page('cursor', null, null)
  }

  if (toolName === 'offline_tasks' || toolName === 'offline_tasks_legacy') {
    const current = integer(params.page) ?? 1
    const returnedPage = integer(response.page)
    if (returnedPage !== undefined && returnedPage !== current)
      return page('page', null, null, 'The service returned a different page.')
    const total = integer(response.page_count)
    if (total === undefined)
      return page('page', null, null)
    return current < total ? page('page', { page: current + 1 }, true) : page('page', null, false)
  }

  if (!offsetTools.has(toolName))
    return undefined

  const offset = integer(params.offset) ?? 0
  const returnedOffset = integer(response.offset) ?? integer(data.offset)
  if (returnedOffset !== undefined && returnedOffset !== offset)
    return page('offset', null, null, 'The service returned a different offset.')

  const list = Array.isArray(response.data) ? response.data : data.list
  const length = Array.isArray(list) ? list.length : undefined
  const total = integer(response.count) ?? integer(data.total)
  const search = toolName === 'files_search' || toolName === 'labels_files'
  if (!length) {
    if (total !== undefined && total > offset)
      return page('offset', null, true, 'The service returned no items before the reported end.')
    const confirmedEnd = search
      ? length === 0 && total !== undefined && (offset === 0 || returnedOffset === offset)
      : length === 0 || total === offset
    return page('offset', null, confirmedEnd ? false : null)
  }

  const nextOffset = offset + length
  if (!Number.isSafeInteger(nextOffset))
    return page('offset', null, null, 'The next offset is out of range.')
  const limit = integer(params.limit) ?? (toolName === 'files_move_targets' ? 50 : defaultPageLimit)
  if (search) {
    const more = total !== undefined && total > nextOffset ? true : null
    if (nextOffset >= searchWindow)
      return page('offset', null, more, 'Only the first 10,000 results are accessible. Narrow your search.')
    return page('offset', { offset: nextOffset, limit: Math.min(limit, searchWindow - nextOffset) }, more)
  }

  if (total !== undefined && nextOffset >= total)
    return page('offset', null, false)
  return page('offset', { offset: nextOffset }, total === undefined ? null : true)
}
