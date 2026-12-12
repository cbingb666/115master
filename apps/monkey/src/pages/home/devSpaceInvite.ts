import { runDefaultEntryRedirect } from '@/utils/defaultEntry'
import { mountSpaceInvite } from './SpaceInvite'

if (!runDefaultEntryRedirect()) {
  if (document.readyState === 'loading') {
    window.addEventListener('DOMContentLoaded', () => mountSpaceInvite(false), { once: true })
  }
  else {
    mountSpaceInvite(false)
  }
}
