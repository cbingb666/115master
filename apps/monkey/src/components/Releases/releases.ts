import { z } from 'zod'
import PKG from '@/../package.json'
import { DATA_CACHE_NAMESPACES, dataCache, HTTP_CACHE_TTL_MS } from '@/utils/cache'
import { randomUUID } from '@/utils/randomUUID'
import { GMRequestInstance } from '@/utils/request/gmRequest'
import { currentTag, isPreviewRelease, PREVIEW_RELEASE_TAG } from './version'

const api = 'https://api.github.com/repos/cbingb666/115master/releases'
const tagUrl = `${api}/tags/${encodeURIComponent(currentTag)}`
const previewTagUrl = `${api}/tags/${encodeURIComponent(PREVIEW_RELEASE_TAG)}`
const pageSize = 10
const pageUrl = (page: number) => `${api}?per_page=${pageSize}&page=${page}`
const release = z.object({
  id: z.number().int().positive(),
  tag_name: z.string().min(1),
  published_at: z.iso.datetime(),
  updated_at: z.iso.datetime().optional(),
  body: z.string().nullish().transform(value => value?.trim() ?? ''),
  html_url: z.string().startsWith(`${PKG.homepage}/releases/tag/`),
  prerelease: z.boolean(),
  draft: z.literal(false),
})

export type Release = z.infer<typeof release>

export function releaseTimestamp(item: Release) {
  return isPreviewRelease(item) ? (item.updated_at ?? item.published_at) : item.published_at
}

const releasePage = z.object({ items: release.array(), more: z.boolean(), listId: z.string().optional() })
const cachedReleasePage = releasePage.extend({ running: z.string() })
type ReleasePage = z.infer<typeof releasePage>
const pending = new Map<string, Promise<ReleasePage>>()
const pendingPreview = new Map<string, Promise<Release | undefined>>()

async function cachedPage(url: string) {
  const cached = await dataCache.get<unknown>(DATA_CACHE_NAMESPACES.http, `release:${url}`).catch(() => undefined)
  if (!cached)
    return
  return cachedReleasePage.safeParse(cached).data
}

function cachePage(url: string, page: ReleasePage) {
  return dataCache.set(
    DATA_CACHE_NAMESPACES.http,
    `release:${url}`,
    { ...page, running: currentTag },
    { ttlMs: HTTP_CACHE_TTL_MS },
  ).catch(() => {})
}

function currentBody(item: Release) {
  return item.tag_name === currentTag && !!item.body
}

async function read(url: string, refresh: boolean, listId?: string): Promise<ReleasePage> {
  const single = url === tagUrl
  const first = url === pageUrl(1)
  if (!refresh) {
    const cached = await cachedPage(url)
    if (single) {
      if (cached?.running === currentTag && cached.items.some(currentBody))
        return cached
      const recent = await cachedPage(pageUrl(1))
      if (recent?.items.some(currentBody))
        return recent
    }
    else if (cached?.running === currentTag && cached.listId && (first || cached.listId === listId)) {
      return cached
    }
  }

  const response = await GMRequestInstance.get(url, {
    credentials: 'omit',
    redirect: 'error',
    signal: AbortSignal.timeout(5000),
  })
  if (!response.ok)
    throw new Error('无法获取发布日志')

  const data: unknown = await response.json()
  const rows = single ? [data] : z.array(z.unknown()).parse(data)
  const items = rows.flatMap((row) => {
    const result = release.safeParse(row)
    return result.success ? [result.data] : []
  })
  if (single && !items.some(currentBody))
    throw new Error('当前版本暂无发布说明')
  if (rows.length && !items.length)
    throw new Error('无有效的公开发布记录')
  const links = response.headers.get('link')
  const more = !single && (links ? links.includes('rel="next"') : rows.length === pageSize)
  const page = { items, more, listId: first ? randomUUID() : listId }
  await cachePage(url, page)
  return page
}

function load(url: string, refresh = false, listId?: string) {
  const key = listId ? `${url}#${listId}` : url
  const existing = pending.get(key)
  if (existing)
    return existing
  const request = read(url, refresh, listId).finally(() => pending.delete(key))
  pending.set(key, request)
  return request
}

export async function loadCurrentRelease() {
  const { items } = await load(tagUrl)
  return items.find(currentBody)
}

async function readPreviewRelease(refresh: boolean): Promise<Release | undefined> {
  try {
    if (!refresh) {
      const cached = await cachedPage(previewTagUrl)
      const item = cached?.running === currentTag ? cached.items.find(isPreviewRelease) : undefined
      if (item)
        return item
    }

    const response = await GMRequestInstance.get(previewTagUrl, {
      credentials: 'omit',
      redirect: 'error',
      signal: AbortSignal.timeout(5000),
    })
    if (!response.ok)
      return undefined

    const parsed = release.safeParse(await response.json())
    if (!parsed.success || !isPreviewRelease(parsed.data))
      return undefined

    await cachePage(previewTagUrl, { items: [parsed.data], more: false })
    return parsed.data
  }
  catch {
    return undefined
  }
}

export function loadPreviewRelease(refresh = false): Promise<Release | undefined> {
  const key = refresh ? `${previewTagUrl}#refresh` : previewTagUrl
  const existing = pendingPreview.get(key)
  if (existing)
    return existing
  const request = readPreviewRelease(refresh).finally(() => pendingPreview.delete(key))
  pendingPreview.set(key, request)
  return request
}

export async function loadReleasePage(page: number, refresh = false, listId?: string): Promise<ReleasePage> {
  const result = await load(pageUrl(page), refresh, page === 1 ? undefined : listId)
  const current = result.items.find(currentBody)
  if (current)
    await cachePage(tagUrl, { items: [current], more: false })
  return { items: result.items, more: result.more, listId: result.listId }
}

export function mergeReleases(previous: Release[], incoming: Release[]) {
  const byId = new Map([...previous, ...incoming].map(item => [item.id, item]))
  return [...byId.values()].sort((a, b) => Date.parse(releaseTimestamp(b)) - Date.parse(releaseTimestamp(a)))
}
