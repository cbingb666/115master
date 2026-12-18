import { shareFlag } from '@/pages/video/data/historyPrivacy'

function matches(value: unknown, expected: number) {
  return value === expected || value === String(expected)
}

export function hasPersonalConflict(value: object, uid: string, fid: string, pickCode?: string) {
  const data = value as Record<string, unknown>
  return [data.aid, data.area_id, data.file_aid, data.file_area_id].some(area => area !== undefined && !matches(area, 1))
    || [data.user_id, data.owner_id, data.file_user_id, data.file_uid].some(id => id !== undefined && !matchesId(id, uid))
    || (data.file_id !== undefined && !matchesId(data.file_id, fid))
    || (pickCode && data.pick_code !== undefined && data.pick_code !== pickCode)
    || shareFlag(data)
    || [data.hidden, data.is_hidden, data.is_private, data.is_secret, data.is_hide, data.hide]
      .some(flag => flag !== undefined && flag !== false && !matches(flag, 0))
}

function matchesId(value: unknown, id: string) {
  return value === id || (Number.isSafeInteger(value) && String(value) === id)
}
