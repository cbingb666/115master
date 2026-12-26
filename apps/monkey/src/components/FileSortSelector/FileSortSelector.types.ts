import type { Share } from '@115master/drive115'
import type { DriveListOrder } from '@/hooks/useDriveList/queryCore'
import type { IconValue } from '@/icons'

export interface Sort {
  name: string
  order: DriveListOrder
  asc: Share.Base.Sorter['asc']
  typeIcon: IconValue
}

export interface Filter {
  name: string
  value: string
  icon: IconValue
}
