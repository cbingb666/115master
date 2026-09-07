import type { Share } from '@115master/drive115'

export function entries(count = 65): Share.Entity.RbItem[] {
  return Array.from({ length: count }, (_, index) => ({
    id: String(1000 + index),
    type: '1',
    file_name: `条目${String(index + 1).padStart(2, '0')}.pdf`,
    file_size: '1024',
    dtime: String(1788739200 - index * 86400),
    status: '0',
    cid: 0,
    parent_name: '资料',
  }))
}
