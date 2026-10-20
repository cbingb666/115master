import type { Share } from '@115master/drive115'
import type { IconValue } from '@/icons'

export interface Sort {
  name: string
  order: Share.Base.Sorter['o']
  asc: Share.Base.Sorter['asc']
  typeIcon: IconValue
  icon: IconValue
}

export interface Filter {
  name: string
  value: string
  icon: IconValue
}
