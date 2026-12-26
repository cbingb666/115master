import type { Api, Share } from '@115master/drive115'
import type { DriveListClient } from '@/components/FileBroswer/runtime'
import { Drive115Error, Drive115ErrorCode } from '@115master/drive115/offline-web'
import { ALL_FILES_LABEL } from '@/constants'
import { getFilesItemId } from '@/utils/filesItem'
import { searchDate, searchIssue } from '@/utils/searchFilters'

export type DriveListOrder = Api.FileApi.Res.Files['order']

interface DriveListProfile {
  size: number
  order: string
  asc: number
  fcMix: number
  suffix: string
  type: string
  fc: string
  nf: string
  keyword: string
  tags: string
  date: string
  star: string
}

export interface DriveListRequest extends DriveListProfile {
  area: string
  cid: string
  page: number
  search: boolean
}

export interface DriveListPage {
  items: Share.Entity.FilesItem[]
  total: number
  path: Share.Entity.PathItem[]
  page: number
  size: number
  order: DriveListOrder
  asc: Share.Base.Sorter['asc']
  fcMix: Share.Base.Sorter['fc_mix']
}

function messageOf(response: { message?: string, error?: string, error_msg?: string }) {
  return response.message ?? response.error ?? response.error_msg ?? '文件列表加载失败'
}

function normalizeItem(item: Share.Entity.FilesItem): Share.Entity.FilesItem {
  if (item.n)
    return item
  const raw = item as Share.Entity.FilesItem & { file_name?: unknown }
  if (typeof raw.file_name !== 'string')
    return item
  return { ...item, n: raw.file_name, ns: item.ns || raw.file_name }
}

function normalize(
  response: Api.FileApi.Res.Files | Api.FileApi.Res.GetFilesSearch,
  request: DriveListRequest,
): DriveListPage {
  if (!Array.isArray(response.data) || typeof response.count !== 'number' || !Number.isFinite(response.count) || response.count < 0)
    throw new Drive115Error('文件列表响应不完整，请重试', Drive115ErrorCode.Unknown)
  return {
    items: response.data.map(normalizeItem),
    total: response.count,
    path: ('path' in response ? response.path ?? [] : []).map(item =>
      item.cid === '0' ? { ...item, name: ALL_FILES_LABEL } : item,
    ),
    page: request.page,
    size: request.size,
    order: response.order,
    asc: response.is_asc,
    fcMix: 'fc_mix' in response ? response.fc_mix : request.fcMix as Share.Base.Sorter['fc_mix'],
  }
}

function pageParams(request: DriveListRequest) {
  return {
    aid: 1,
    cid: request.cid,
    show_dir: 1,
    offset: (request.page - 1) * request.size,
    limit: request.size,
    format: 'json',
  } as const
}

function listParams(request: DriveListRequest): Api.FileApi.Req.GetFiles {
  return {
    ...pageParams(request),
    natsort: 1,
    ...(request.order === 'star_time'
      ? { asc: request.asc as Share.Base.Sorter['asc'], fc_mix: 1 as const }
      : (request.order || request.asc || request.fcMix) && {
          o: request.order as Share.Base.Sorter['o'],
          asc: request.asc as Share.Base.Sorter['asc'],
          fc_mix: request.fcMix as Share.Base.Sorter['fc_mix'],
        }),
    ...(request.area === 'star' && {
      star: 1 as const,
      ...(request.order && request.order !== 'star_time' && { custom_order: 1 as const }),
    }),
    ...(request.area === 'all' && request.star === '1' && { star: 1 as const, cur: 1 as const }),
    ...(request.suffix && { suffix: request.suffix }),
    ...(request.type && { type: Number(request.type) }),
    ...(request.nf && { nf: request.nf }),
  }
}

function searchParams(request: DriveListRequest): Api.FileApi.Req.GetFilesSearch {
  return {
    ...pageParams(request),
    search_value: request.keyword,
    ...(request.tags && { file_label: request.tags }),
    ...(request.suffix && { suffix: request.suffix }),
    ...(request.type && { type: Number(request.type) }),
    ...(request.fc && { fc: Number(request.fc) as Api.FileApi.Req.GetFilesSearch['fc'] }),
    ...(searchDate(request.date) && { date: searchDate(request.date) }),
    ...((request.order || request.asc || request.fcMix) && {
      o: request.order as Share.Base.Sorter['o'],
      asc: request.asc as Share.Base.Sorter['asc'],
      fc_mix: request.fcMix as Share.Base.Sorter['fc_mix'],
    }),
  }
}

export async function fetchDriveListPageWithClient(
  client: Pick<DriveListClient, 'getFiles' | 'getFilesWithFallback' | 'searchFiles'>,
  request: DriveListRequest,
  signal?: AbortSignal,
  options: { singleEndpoint?: boolean } = {},
): Promise<DriveListPage> {
  if (request.search || request.tags) {
    const issue = searchIssue({ ...request, star: request.star === '1' })
    if (issue)
      throw new Drive115Error(issue, Drive115ErrorCode.Unknown)
  }
  const response = request.search || request.tags
    ? await client.searchFiles(searchParams(request), signal)
    : options.singleEndpoint
      ? await client.getFiles(listParams(request), signal)
      : await client.getFilesWithFallback(listParams(request), signal)
  if (!response.state)
    throw new Drive115Error(messageOf(response), Drive115ErrorCode.Unknown)
  return normalize(response, request)
}

export function mergeDriveListPages(pages: DriveListPage[]): DriveListPage | undefined {
  const first = pages[0]
  const last = pages[pages.length - 1]
  if (!first || !last)
    return undefined

  const items = new Map(pages.flatMap(page => (
    page.items.map(item => [getFilesItemId(item), item] as const)
  )))
  const path = pages.reduce((current, page) => page.path.length > 0 ? page.path : current, first.path)
  return {
    ...last,
    items: [...items.values()],
    path,
    page: Math.max(...pages.map(page => page.page)),
  }
}
