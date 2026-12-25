export type PlayerPreferenceSection = 'play' | 'controls' | 'shortcuts'
export type MagnetPreferenceSection = 'blocked'

export type PreferenceSection = (
  | readonly ['account']
  | readonly ['display']
  | readonly ['search']
  | readonly ['cache']
  | readonly ['magnet']
  | readonly ['magnet', MagnetPreferenceSection]
  | readonly ['player']
  | readonly ['player', PlayerPreferenceSection]
  | readonly ['library']
  | readonly ['sources']
  | readonly ['releases']
  | readonly ['about']
)

export type PreferenceSectionRoot = PreferenceSection[0]

interface PreferenceSectionItem {
  id: PreferenceSectionRoot
  label: string
  target: PreferenceSection
  desktop?: PreferenceSection
}

export const PREFERENCE_SECTIONS: readonly PreferenceSectionItem[] = [
  { id: 'account', label: '账号', target: ['account'] },
  { id: 'display', label: '浏览', target: ['display'] },
  { id: 'search', label: '搜索', target: ['search'] },
  { id: 'cache', label: '缓存', target: ['cache'] },
  { id: 'magnet', label: '磁力下载', target: ['magnet'] },
  { id: 'player', label: '播放器', target: ['player'], desktop: ['player', 'play'] },
  { id: 'library', label: '影库', target: ['library'] },
  { id: 'sources', label: '影片来源', target: ['sources'] },
  { id: 'releases', label: '发布日志', target: ['releases'] },
  { id: 'about', label: '关于', target: ['about'] },
]

interface PlayerPreferenceSectionItem {
  id: PlayerPreferenceSection
  label: string
  target: PreferenceSection
}

export const PLAYER_PREFERENCE_SECTIONS: readonly PlayerPreferenceSectionItem[] = [
  { id: 'play', label: '播放', target: ['player', 'play'] },
  { id: 'controls', label: '控制栏', target: ['player', 'controls'] },
  { id: 'shortcuts', label: '快捷键', target: ['player', 'shortcuts'] },
]

export function preferenceSectionLabel(section: PreferenceSection) {
  if (section.length === 1)
    return PREFERENCE_SECTIONS.find(item => item.id === section[0])?.label ?? '偏好设置'
  if (section[0] === 'magnet')
    return section[1] === 'blocked' ? '停用的网站' : '磁力下载'
  return PLAYER_PREFERENCE_SECTIONS.find(item => item.id === section[1])?.label ?? '播放器'
}

export function parentPreferenceSection(section: PreferenceSection): PreferenceSection | null {
  if (section.length === 1)
    return null
  return section[0] === 'magnet' ? ['magnet'] : ['player']
}
