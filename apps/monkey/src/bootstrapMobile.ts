import { clearStayOfficial, markEntryNavigation, MASTER_LOGIN_URL, runDefaultEntryRedirect } from './utils/defaultEntry'
import { readMobileDefaultOpenMaster } from './utils/defaultEntryPreference'

function mountMobileEntry() {
  const host = document.createElement('div')
  host.id = '115master-mobile-entry'
  const shadow = host.attachShadow({ mode: 'open' })
  const style = document.createElement('style')
  style.textContent = `
    a {
      position: fixed;
      right: max(1rem, env(safe-area-inset-right));
      bottom: max(1rem, env(safe-area-inset-bottom));
      z-index: var(--ui-z-host, 1000);
      display: inline-flex;
      align-items: center;
      min-height: 44px;
      padding: 0 1rem;
      border-radius: 999px;
      background: #18181b;
      color: white;
      font: 600 0.875rem system-ui, sans-serif;
      text-decoration: none;
      box-shadow: 0 2px 12px #0004;
    }
  `
  const link = document.createElement('a')
  link.href = MASTER_LOGIN_URL
  link.textContent = '进入 115Master'
  link.addEventListener('click', (event) => {
    if (event.button === 0 && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) {
      clearStayOfficial()
      markEntryNavigation()
    }
  })
  shadow.append(style, link)
  document.body.append(host)
}

if (!runDefaultEntryRedirect({ enabled: readMobileDefaultOpenMaster() })) {
  if (document.readyState === 'loading')
    document.addEventListener('DOMContentLoaded', mountMobileEntry, { once: true })
  else
    mountMobileEntry()
}
