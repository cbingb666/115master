import type { ViewType } from './FileViewType'
import { I } from '@/icons'
import { VIEW_TYPE_OPTIONS } from './FileViewType'

export type DriveView = ViewType | 'gallery'

export const DRIVE_VIEWS = [
  ...VIEW_TYPE_OPTIONS,
  { value: 'gallery', label: '长廊', icon: I.FILE_VIDEO },
] as const
