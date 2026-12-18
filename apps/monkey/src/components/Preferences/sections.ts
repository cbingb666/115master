export type PlayerPreferenceSection = 'play' | 'controls' | 'shortcuts'

export type PreferenceSection = (
  | readonly ['account']
  | readonly ['display']
  | readonly ['offline']
  | readonly ['search']
  | readonly ['cache']
  | readonly ['player']
  | readonly ['player', PlayerPreferenceSection]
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
  { id: 'display', label: '显示与浏览', target: ['display'] },
  { id: 'offline', label: '离线下载', target: ['offline'] },
  { id: 'search', label: '搜索', target: ['search'] },
  { id: 'cache', label: '缓存空间', target: ['cache'] },
  { id: 'player', label: '播放器', target: ['player'], desktop: ['player', 'play'] },
  { id: 'sources', label: '影片外部源', target: ['sources'] },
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
  return PLAYER_PREFERENCE_SECTIONS.find(item => item.id === section[1])?.label ?? '播放器'
}

export function parentPreferenceSection(section: PreferenceSection): PreferenceSection | null {
  if (section.length === 1)
    return null
  return ['player']
}
