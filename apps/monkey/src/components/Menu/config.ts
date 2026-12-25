import type { MenuItem } from './Menu.types'
import { ALL_FILES_LABEL } from '@/constants'
import { I } from '@/icons'

export const FILE_MENU_CONFIG: MenuItem[] = [
  {
    id: 'files',
    icon: I.ALL_FILE,
    name: ALL_FILES_LABEL,
    to: {
      name: 'drive',
      params: {
        cid: '',
      },
    },
    activeMatch: {
      name: 'drive',
      notParams: { area: ['star', 'recent', 'trash', 'share', 'search'] },
    },
  },
  {
    id: 'star',
    icon: I.BOOKMARK,
    name: '收藏',
    to: '/drive/star',
    activeMatch: {
      name: 'drive',
      params: { area: 'star' },
    },
  },
  {
    id: 'recent',
    icon: I.HISTORY,
    name: '最近播放',
    to: '/drive/recent',
    activeMatch: { name: 'drive', params: { area: 'recent' } },
  },
  {
    id: 'trash',
    icon: I.DELETE,
    name: '回收站',
    to: { name: 'trash' },
    activeMatch: { name: 'trash' },
  },
]

export const LIBRARY_MENU_CONFIG: MenuItem[] = [
  {
    id: 'library',
    icon: I.MEDIA_LIBRARY,
    name: '影库',
    to: '/library',
  },
]

export const MENU_CONFIG: MenuItem[] = [
  ...FILE_MENU_CONFIG,
  ...LIBRARY_MENU_CONFIG,
]
