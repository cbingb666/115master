import type { RecentItem } from './model'

export interface RecentQuery {
  status: 'all' | 'unfinished' | 'finished'
  ascending: boolean
  keyword: string
  tags: readonly string[]
  starred: boolean
}

export function selectRecent(source: RecentItem[], query: RecentQuery) {
  const search = query.keyword.trim().toLowerCase()
  const matches = source.filter(item => (
    (!search || item.name.toLowerCase().includes(search))
    && (!query.starred || item.starred)
    && (!query.tags.length || query.tags.some(tag => item.tags.includes(tag)))
    && (query.status === 'all'
      || (query.status === 'finished' && item.done)
      || (query.status === 'unfinished' && !item.done && (item.done === false || (item.seconds ?? 0) > 0)))
  ))
  if (query.ascending)
    matches.sort((a, b) => (a.watchedAt ?? Infinity) - (b.watchedAt ?? Infinity))
  return matches
}

export function groupRecent(items: RecentItem[], page: number, size: number, now: Date) {
  const start = (page - 1) * size
  const groups: { title: string, continued: boolean, items: RecentItem[] }[] = []
  const yesterday = new Date(now)
  yesterday.setDate(now.getDate() - 1)
  function label(item: RecentItem) {
    if (!item.watchedAt)
      return '时间未知'
    const day = new Date(item.watchedAt * 1000)
    if (day.toDateString() === now.toDateString())
      return '今天'
    if (day.toDateString() === yesterday.toDateString())
      return '昨天'
    return `${day.getFullYear()}年${day.getMonth() + 1}月${day.getDate()}日`
  }

  for (const item of items.slice(start, start + size)) {
    const title = label(item)
    const last = groups[groups.length - 1]
    if (last?.title === title)
      last.items.push(item)
    else
      groups.push({ title, continued: !last && start > 0 && title !== '时间未知' && label(items[start - 1]!) === title, items: [item] })
  }
  return groups
}
