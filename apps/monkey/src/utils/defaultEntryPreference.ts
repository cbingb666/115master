import { GM_getValue, GM_setValue } from '$'
import GM_VALUE_KEY from '@/constants/gm.value.key'
import { readDefaultOpenMasterSetting } from './defaultEntry'

export function readMobileDefaultOpenMaster(): boolean {
  try {
    return GM_getValue(GM_VALUE_KEY.DEFAULT_OPEN_MASTER) === true
  }
  catch {
    return false
  }
}

export function syncDefaultOpenMasterSetting(): void {
  const enabled = readDefaultOpenMasterSetting()
  if (enabled === readMobileDefaultOpenMaster())
    return
  try {
    GM_setValue(GM_VALUE_KEY.DEFAULT_OPEN_MASTER, enabled)
  }
  catch {}
}
