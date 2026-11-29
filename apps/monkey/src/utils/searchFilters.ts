import type { LocationQuery } from 'vue-router'
import { decodeTagIds } from './tagFilter'

/** 115 搜索日期按创建时间匹配年、月或日，不支持区间。 */
export function searchDate(input: string) {
  const value = input.trim()
  if (!/^[1-9]\d{3}(?:-(?:0[1-9]|1[0-2])(?:-(?:0[1-9]|[12]\d|3[01]))?)?$/.test(value))
    return ''
  const parts = value.split('-')
  const date = new Date(`${parts[0]}-${parts[1] ?? '01'}-${parts[2] ?? '01'}T00:00:00Z`)
  return date.toISOString().slice(0, value.length) === value ? value : ''
}

export function searchSuffix(input: string) {
  const value = input.trim().replace(/^\./, '').toLowerCase()
  return /^[a-z0-9][a-z0-9_-]{0,19}$/.test(value) ? value : ''
}

export function searchFilters(query: LocationQuery = {}, cid = '0') {
  const text = (key: string) => typeof query[key] === 'string' ? query[key] : ''
  return {
    cid: /^\d+$/.test(cid) ? cid : '0',
    type: /^(?:[1-7]|99)$/.test(text('type')) ? text('type') : '',
    suffix: searchSuffix(text('suffix')),
    tags: decodeTagIds(text('tags')),
    date: searchDate(text('date')),
    star: text('star') === '1',
  }
}

/** 搜索入口和 URL 请求共用服务端能力约束，避免成功响应被误当成空结果。 */
export function searchIssue(input: { keyword?: string, tags?: string, date?: string, star?: boolean }) {
  if (input.star)
    return '搜索暂不支持按收藏状态筛选，请使用侧栏「收藏」入口'
  if (!input.keyword?.trim() && !input.tags?.trim() && !searchDate(input.date ?? ''))
    return '请补充搜索关键词，或选择标签、创建日期后搜索'
  return ''
}
