import { z } from 'zod'
import PKG from '@/../package.json'
import { gmRequestCache } from '@/utils/cache/gmRequestCache'
import { GMRequestInstance } from '@/utils/request/gmRequest'
import { currentTag } from './version'

const api = 'https://api.github.com/repos/cbingb666/115master/releases'
const tagUrl = `${api}/tags/${encodeURIComponent(currentTag)}`
const pageSize = 10
const pageUrl = (page: number) => `${api}?per_page=${pageSize}&page=${page}`
const release = z.object({
  id: z.number().int().positive(),
  tag_name: z.string().min(1),
  published_at: z.iso.datetime(),
  body: z.string().nullish().transform(value => value?.trim() ?? ''),
  html_url: z.string().startsWith(`${PKG.homepage}/releases/tag/`),
  prerelease: z.boolean(),
  draft: z.literal(false),
})

export type Release = z.infer<typeof release>

const releasePage = z.object({ items: release.array(), more: z.boolean() })
const cachedReleasePage = releasePage.extend({ running: z.string() })
type ReleasePage = z.infer<typeof releasePage>
const pending = new Map<string, Promise<ReleasePage>>()

async function cachedPage(url: string) {
  const response = await gmRequestCache.get(url).catch(() => null)
  if (!response)
    return
  return cachedReleasePage.safeParse(await response.json().catch(() => null)).data
}

function cachePage(url: string, page: ReleasePage) {
  return gmRequestCache.set(url, Response.json({ ...page, running: currentTag })).catch(() => {})
}

function currentBody(item: Release) {
  return item.tag_name === currentTag && !!item.body
}

async function read(url: string, refresh: boolean): Promise<ReleasePage> {
  const single = url === tagUrl
  if (!refresh) {
    const cached = await cachedPage(url)
    if (cached?.running === currentTag && (!single || cached.items.some(currentBody)))
      return cached
    if (single) {
      const recent = await cachedPage(pageUrl(1))
      if (recent?.items.some(currentBody))
        return recent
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
  const page = { items, more }
  await cachePage(url, page)
  return page
}

function load(url: string, refresh = false) {
  const existing = pending.get(url)
  if (existing)
    return existing
  const request = read(url, refresh).finally(() => pending.delete(url))
  pending.set(url, request)
  return request
}

export async function loadCurrentRelease() {
  const { items } = await load(tagUrl)
  return items.find(currentBody)
}

export async function loadReleasePage(page: number, refresh = false) {
  const result = await load(pageUrl(page), refresh)
  const current = result.items.find(currentBody)
  if (current)
    await cachePage(tagUrl, { items: [current], more: false })
  return { items: result.items, more: result.more }
}

export function mergeReleases(previous: Release[], incoming: Release[]) {
  const byId = new Map([...previous, ...incoming].map(item => [item.id, item]))
  return [...byId.values()].sort((a, b) => Date.parse(b.published_at) - Date.parse(a.published_at))
}
