import type { MenuItem } from './Menu.types'
import { I } from '@/icons'

export const MENU_CONFIG: MenuItem[] = [
  {
    id: 'files',
    icon: I.ALL_FILE,
    name: '全部文件',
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
    icon: I.STAR,
    name: '星标',
    to: '/drive/star',
    activeMatch: {
      name: 'drive',
      params: { area: 'star' },
    },
  },
  {
    id: 'trash',
    icon: I.DELETE,
    name: '回收站',
    to: { name: 'trash' },
    activeMatch: { name: 'trash' },
  },
]
