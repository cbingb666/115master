import type { Filter, Sort } from './FileSortSelector.types'
import { I } from '@/icons'

export const FILTER_OPTIONS: Filter[] = [
  { name: '全部', value: '', icon: I.ALL_FILE },
  { name: '视频', value: '4', icon: I.FILE_VIDEO },
  { name: '音频', value: '3', icon: I.FILE_AUDIO },
  { name: '图片', value: '2', icon: I.FILE_IMAGE },
  { name: '文档', value: '1', icon: I.DOCUMENT },
  { name: '软件', value: '6', icon: I.FILE_SOFTWARE },
  { name: '压缩包', value: '5', icon: I.FILE_ARCHIVE },
  { name: '其他', value: '99', icon: I.FILE_OTHER },
]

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
    name: '最小优先',
    order: 'file_size',
    asc: 1,
    typeIcon: I.SORT_SIZE_MIN,
  },
  {
    name: '最大优先',
    order: 'file_size',
    asc: 0,
    typeIcon: I.SORT_SIZE_MAX,
  },
]
