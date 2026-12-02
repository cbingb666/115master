import { mountSpaceInvite } from './SpaceInvite'

if (document.readyState === 'loading') {
  window.addEventListener('DOMContentLoaded', () => mountSpaceInvite(false), { once: true })
}
else {
  mountSpaceInvite(false)
}
