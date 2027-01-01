import type { KeySourceName, ScrapableMediaCategory } from '@/gallery/preferences'
import type { ShortcutScope } from '@/preferences/driveShortcuts'
import { MEDIA_CATEGORY_LABELS, SCRAPABLE_MEDIA_CATEGORIES } from '@115master/movie-source'
import { KEY_SOURCE_NAMES } from '@/gallery/preferences'

export type PlayerPreferenceSection = 'play' | 'controls' | 'shortcuts'
export type MagnetPreferenceSection = 'blocked'

export type LibrarySourceSection = ScrapableMediaCategory | 'keys' | 'helpers' | 'sites' | 'offline'
export type LibraryPreferenceSection
  = | readonly ['library']
    | readonly ['library', 'scope']
    | readonly ['library', 'sources']
    | readonly ['library', 'sources', LibrarySourceSection]
    | readonly ['library', 'sources', 'keys', KeySourceName]

export type PreferenceSection = (
  | readonly ['account']
  | readonly ['display']
  | readonly ['search']
  | readonly ['shortcuts']
  | readonly ['shortcuts', ShortcutScope]
  | readonly ['cache']
  | readonly ['magnet']
  | readonly ['magnet', MagnetPreferenceSection]
  | readonly ['player']
  | readonly ['player', PlayerPreferenceSection]
  | LibraryPreferenceSection
  | readonly ['releases']
  | readonly ['about']
)

export type PreferenceSectionRoot = PreferenceSection[0]

const LIBRARY_SOURCE_LABELS = {
  movie: `${MEDIA_CATEGORY_LABELS.movie}来源`,
  tv_episode: `${MEDIA_CATEGORY_LABELS.tv_episode}来源`,
  anime: `${MEDIA_CATEGORY_LABELS.anime}来源`,
  jav_code: `${MEDIA_CATEGORY_LABELS.jav_code}来源`,
  keys: '来源密钥',
  helpers: '辅助识别',
  offline: '离线资料库',
  sites: '站点地址',
} satisfies Record<LibrarySourceSection, string>

interface LibraryPreferenceSearchItem {
  target: LibraryPreferenceSection
  label?: string
  keywords: readonly string[]
}

const LIBRARY_PREFERENCE_SEARCH: readonly LibraryPreferenceSearchItem[] = [
  { target: ['library', 'scope'], keywords: ['扫描范围', '扫描', '扫描目录', '选定目录'] },
  { target: ['library'], label: '自动匹配新视频', keywords: ['自动匹配', '自动匹配新视频'] },
  { target: ['library', 'sources'], keywords: ['影片来源', '来源', '来源顺序', 'NFO', '本地 NFO', '优先读取本地 NFO', '分类', '启用', '在线来源', '播放页显示影片信息'] },
  ...SCRAPABLE_MEDIA_CATEGORIES.map(category => ({
    target: ['library', 'sources', category] as const,
    keywords: [MEDIA_CATEGORY_LABELS[category], LIBRARY_SOURCE_LABELS[category]],
  })),
  { target: ['library', 'sources', 'offline'], keywords: ['离线资料库', 'R18.dev'] },
  { target: ['library', 'sources', 'keys'], keywords: ['来源密钥', 'Key', 'API Key', 'Access Token'] },
  { target: ['library', 'sources', 'helpers'], keywords: ['辅助识别'] },
  { target: ['library', 'sources', 'sites'], keywords: ['站点地址', '站点'] },
  ...KEY_SOURCE_NAMES.map(source => ({ target: ['library', 'sources', 'keys', source] as const, keywords: [source] })),
]

export function findLibraryPreference(query: string) {
  const exact = LIBRARY_PREFERENCE_SEARCH.find(item => item.keywords.some(keyword => keyword.toLowerCase() === query))
  const item = exact ?? LIBRARY_PREFERENCE_SEARCH.find(item => item.keywords.some(keyword => keyword.toLowerCase().includes(query)))
  if (item)
    return { target: item.target, label: item.label ?? preferenceSectionLabel(item.target) }
}

interface PreferenceSectionItem {
  id: PreferenceSectionRoot
  label: string
  target: PreferenceSection
  desktop?: PreferenceSection
  /** 搜索索引：分类名之外，同时覆盖该分区内的具体设置项与常见叫法 */
  keywords: readonly string[]
}

export const PREFERENCE_SECTIONS: readonly PreferenceSectionItem[] = [
  {
    id: 'account',
    label: '账号',
    target: ['account'],
    keywords: ['账号', '登录', '退出登录', '切换账号', '用户信息'],
  },
  {
    id: 'display',
    label: '浏览',
    target: ['display'],
    keywords: ['浏览', '主题', '深色', '浅色', '动画', '启动', '打开即进', 'Space', '加载方式', '翻页', '滚动加载', '演员头像', '影片资料', '115 原生列表', '放大倍数', '图片浏览'],
  },
  {
    id: 'search',
    label: '搜索',
    target: ['search'],
    keywords: ['搜索', '搜索历史', '保留条数', '历史记录'],
  },
  {
    id: 'shortcuts',
    label: '快捷键',
    target: ['shortcuts'],
    keywords: ['快捷键', '按键', '键盘', '网盘', '预览', '改键', '查找文件', '移动', '重命名', '播放暂停'],
  },
  {
    id: 'cache',
    label: '缓存',
    target: ['cache'],
    keywords: ['缓存', '清理缓存', '清除缓存', '占用空间', '本地数据'],
  },
  {
    id: 'magnet',
    label: '磁力下载',
    target: ['magnet'],
    keywords: ['磁力', '磁力下载', 'magnet', 'ed2k', '电驴', '电驴磁力', '离线下载', '离线任务', '一键打开', '一键离线', '磁力链接', '电驴链接', '站外检测', '拦截', '排除', '裸哈希', '停用网站'],
  },
  {
    id: 'player',
    label: '播放器',
    target: ['player'],
    desktop: ['player', 'play'],
    keywords: ['播放器', '播放', '控制栏', '字幕', '音量', '画质', '进度条'],
  },
  {
    id: 'library',
    label: '影库',
    target: ['library'],
    keywords: ['影库', '使用引导', '开启引导', '重新查看', '关闭影库', '关闭', '清空', '清空影库数据', '扫描与匹配', '匹配记录'],
  },
  {
    id: 'releases',
    label: '发布日志',
    target: ['releases'],
    keywords: ['发布日志', '更新日志', '版本', '更新', '发布说明'],
  },
  {
    id: 'about',
    label: '关于',
    target: ['about'],
    keywords: ['关于', '版本', '调试', '调试模式', '赞助', '相关链接', '播放引擎', 'GitHub', '提交反馈'],
  },
]

interface PlayerPreferenceSectionItem {
  id: PlayerPreferenceSection
  label: string
  target: PreferenceSection
}

export const PLAYER_PREFERENCE_SECTIONS: readonly PlayerPreferenceSectionItem[] = [
  { id: 'play', label: '播放', target: ['player', 'play'] },
  { id: 'controls', label: '控制栏', target: ['player', 'controls'] },
  { id: 'shortcuts', label: '快捷键', target: ['shortcuts', 'player'] },
]

export function preferenceSectionLabel(section: PreferenceSection) {
  if (section.length === 1)
    return PREFERENCE_SECTIONS.find(item => item.id === section[0])?.label ?? '偏好设置'
  if (section[0] === 'shortcuts')
    return '快捷键'
  if (section[0] === 'library') {
    if (section[1] === 'scope')
      return '扫描范围'
    if (section[3])
      return section[3]
    return section[2] ? LIBRARY_SOURCE_LABELS[section[2]] : '影片来源'
  }
  if (section[0] === 'magnet')
    return section[1] === 'blocked' ? '停用的网站' : '磁力下载'
  return PLAYER_PREFERENCE_SECTIONS.find(item => item.id === section[1])?.label ?? '播放器'
}

export function parentPreferenceSection(section: PreferenceSection): PreferenceSection | null {
  if (section.length === 1 || section[0] === 'shortcuts')
    return null
  if (section[0] === 'library' && section[1] === 'sources') {
    if (section[3])
      return ['library', 'sources', 'keys']
    if (section[2])
      return ['library', 'sources']
  }
  return [section[0]]
}
