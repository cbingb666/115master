import { GM_openInTab } from '$'
import PKG from '@/../package.json'
import { I } from '@/icons'

export const ABOUT_LINKS = [
  { href: PKG.homepage, title: 'GitHub 主页', icon: I.GITHUB },
  {
    href: `${PKG.bugs.url}/new/choose`,
    title: '提交反馈',
    icon: I.FEEDBACK,
    rel: 'noopener noreferrer',
  },
]

export const ABOUT_SPONSOR = { title: '赞助', icon: I.SPONSOR }

export function openAboutLink(event: MouseEvent, href: string) {
  if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey)
    return
  if (typeof GM_openInTab !== 'function')
    return
  event.preventDefault()
  GM_openInTab(href, { active: true })
}
