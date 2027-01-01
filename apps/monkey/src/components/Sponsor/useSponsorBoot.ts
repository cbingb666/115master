import { hasClickedSponsorForCurrentVersion } from './sponsorClick'
import { useSponsorDialog } from './SponsorDialog'

export function isReturningSession() {
  const key = '115master_first_session'
  try {
    if (sessionStorage.getItem(key))
      return false
    if (localStorage.getItem(key))
      return true
    sessionStorage.setItem(key, '1')
    localStorage.setItem(key, '1')
  }
  catch {
    return false
  }
  return false
}

export function useSponsorBoot() {
  const open = useSponsorDialog()
  if (!hasClickedSponsorForCurrentVersion())
    open()
}
