import type { Filter, Sort } from './FileSortSelector.types'
import { I } from '@/icons'

export const FAVORITE_ONLY_LABEL = '只看收藏'

const ALL_FILES_FILTER: Filter = { name: '全部', value: '', icon: I.ALL_FILE }

export const FILTER_OPTIONS: Filter[] = [
  ALL_FILES_FILTER,
  { name: '视频', value: '4', icon: I.FILE_VIDEO },
  { name: '音频', value: '3', icon: I.FILE_AUDIO },
  { name: '图片', value: '2', icon: I.FILE_IMAGE },
  { name: '文档', value: '1', icon: I.DOCUMENT },
  { name: '软件', value: '6', icon: I.FILE_SOFTWARE },
  { name: '压缩包', value: '5', icon: I.FILE_ARCHIVE },
  { name: '其他', value: '99', icon: I.FILE_OTHER },
]

export const RECENT_FILTER_OPTIONS = [
  { name: '全部', value: '', icon: I.ALL_FILE },
  { name: '未看完', value: 'unfinished', icon: I.HISTORY },
  { name: '已看完', value: 'finished', icon: I.CHECK },
] as const

export function getFileFilterPresentation({ type, favoriteOnly, recent }: {
  recent?: boolean
  type: string
  favoriteOnly: boolean
}): {
  option: Filter
  icon: Filter['icon']
  summary: string
} {
  const option = (recent ? RECENT_FILTER_OPTIONS : FILTER_OPTIONS).find(option => option.value === type) ?? ALL_FILES_FILTER
  const typeIcon = type ? option.icon : I.FILTER
  return {
    option,
    icon: favoriteOnly ? I.BOOKMARK_FILL : typeIcon,
    summary: favoriteOnly ? `${option.name}、${FAVORITE_ONLY_LABEL}` : option.name,
  }
}

export const SORT_OPTIONS: Sort[] = [
  {
    name: '最早创建',
    order: 'user_ptime',
    asc: 1,
    typeIcon: I.SORT_CREATED,
  },
  {
    name: '最近创建',
    order: 'user_ptime',
    asc: 0,
    typeIcon: I.SORT_CREATED,
  },
  {
    name: '最早修改',
    order: 'user_utime',
    asc: 1,
    typeIcon: I.SORT_UPDATED,
  },
  {
    name: '最近修改',
    order: 'user_utime',
    asc: 0,
    typeIcon: I.SORT_UPDATED,
  },
  {
    name: '最早打开',
    order: 'user_otime',
    asc: 1,
    typeIcon: I.SORT_OPENED,
  },
  {
    name: '最近打开',
    order: 'user_otime',
    asc: 0,
    typeIcon: I.SORT_OPENED,
  },
  {
    name: '名称 A–Z',
    order: 'file_name',
    asc: 1,
    typeIcon: I.SORT_NAME,
  },
  {
    name: '名称 Z–A',
    order: 'file_name',
    asc: 0,
    typeIcon: I.SORT_NAME,
  },
  {
    name: '从小到大',
    order: 'file_size',
    asc: 1,
    typeIcon: I.SORT_SIZE_MIN,
  },
  {
    name: '从大到小',
    order: 'file_size',
    asc: 0,
    typeIcon: I.SORT_SIZE_MAX,
  },
]

const FAVORITE_SORT_OPTIONS: Sort[] = [
  { name: '最近收藏', order: 'star_time', asc: 0, typeIcon: I.BOOKMARK_FILL },
  { name: '最早收藏', order: 'star_time', asc: 1, typeIcon: I.BOOKMARK_FILL },
  ...SORT_OPTIONS,
]

export function getSortOptions(favorites: boolean) {
  return favorites ? FAVORITE_SORT_OPTIONS : SORT_OPTIONS
}
