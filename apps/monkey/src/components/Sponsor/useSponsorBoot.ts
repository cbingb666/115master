import { hasClickedSponsorForCurrentVersion } from './sponsorClick'
import { useSponsorDialog } from './SponsorDialog'

export function useSponsorBoot() {
  const open = useSponsorDialog()
  if (!hasClickedSponsorForCurrentVersion())
    open()
}
