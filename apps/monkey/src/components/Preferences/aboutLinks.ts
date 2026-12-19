import PKG from '@/../package.json'
import { I } from '@/icons'

export const ABOUT_RELEASES = { href: `${PKG.homepage}/releases`, title: '查看所有版本', icon: I.EXTERNAL_LINK }
export const ABOUT_STABLE_INSTALL = {
  href: `${PKG.homepage}/releases/latest/download/115master.user.js`,
  title: '切回正式版',
  icon: I.EXTERNAL_LINK,
}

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
