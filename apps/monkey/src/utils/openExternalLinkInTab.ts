import { GM_openInTab } from '$'

export function openExternalLinkInTab(event: MouseEvent, href: string) {
  if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey)
    return
  if (typeof GM_openInTab !== 'function')
    return
  event.preventDefault()
  GM_openInTab(href, { active: true })
}
