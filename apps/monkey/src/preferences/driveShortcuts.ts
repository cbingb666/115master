import type { ActionMetadata, ShortcutsCatalog, ShortcutsPreference } from '@115master/shared/shortcuts'
import { getPlatform, normalizeShortcutsPreference, parseShortcutsPreference, SUBTITLE_PREVIEW_KEYS } from '@115master/shared/shortcuts'

export type ShortcutScope = 'drive' | 'preview' | 'player'

export const SHORTCUT_SCOPES: Record<ShortcutScope, string> = {
  drive: '网盘',
  preview: '预览',
  player: '播放器',
}

export const primaryKey = getPlatform() === 'mac' ? 'Meta' : 'Control'

interface ScopedAction extends ActionMetadata {
  keys: string[]
  context?: string
  fixed?: boolean
}

const find = { key: 'find', name: '查找文件' }
const organize = { key: 'organize', name: '整理文件' }
const list = { key: 'list', name: '列表操作' }
const search = { key: 'search', name: '搜索框内' }
const image = { key: 'image', name: '图片预览' }
const subtitle = { key: 'subtitle', name: '字幕预览' }
const video = { key: 'video', name: '视频快览' }
const nfo = { key: 'nfo', name: 'NFO 预览' }

export const DRIVE_ACTIONS = {
  searchAll: { name: '搜索全部文件', group: find, keys: ['s'], tip: '在网盘列表中打开搜索' },
  searchCurrent: { name: '搜索当前目录', group: find, keys: ['Shift+s'], tip: '包含当前文件夹和子文件夹' },
  locate: { name: '打开所在文件夹', group: find, keys: ['o'], tip: '定位当前结果在所在文件夹中的位置' },
  rename: { name: '重命名', group: organize, keys: ['r'], tip: '重命名当前项或唯一勾选的项目' },
  move: { name: '移动到', group: organize, keys: ['m'], tip: '先勾选文件，再选择目标文件夹' },
  tag: { name: '打标签', group: organize, keys: [], tip: '为勾选的文件打标签' },
  newFolder: { name: '新建文件夹', group: organize, keys: [], tip: '在可写目录内创建' },
  info: { name: '文件信息', group: organize, keys: [], tip: '查看单项的路径、类型和大小' },
} satisfies Record<string, ScopedAction>

export type DriveActionId = keyof typeof DRIVE_ACTIONS

export const LIST_ACTIONS = {
  up: { name: '向上移动焦点', group: list, keys: ['ArrowUp'], fixed: true },
  down: { name: '向下移动焦点', group: list, keys: ['ArrowDown'], fixed: true },
  rangeUp: { name: '向上连续选择', group: list, keys: ['Shift+ArrowUp'], fixed: true },
  rangeDown: { name: '向下连续选择', group: list, keys: ['Shift+ArrowDown'], fixed: true },
  toggle: { name: '勾选或取消当前项', group: list, keys: ['Space'], fixed: true },
  open: { name: '打开当前项', group: list, keys: ['Enter'], fixed: true },
  selectAll: { name: '全选已加载项', group: list, keys: [`${primaryKey}+a`], fixed: true },
  escape: { name: '关闭上层或取消勾选', group: list, keys: ['Escape'], fixed: true },
} satisfies Record<string, ScopedAction>

const SEARCH_ACTIONS = {
  searchFilter: { name: '筛选条件', group: search, keys: ['@'], tip: '在开头或空格后输入，Tab 补全命令' },
  searchTag: { name: '按标签搜索', group: search, keys: ['#'], tip: '空格多选，Enter 确认' },
  searchChoose: { name: '切换候选项', group: search, keys: ['ArrowUp', 'ArrowDown'] },
  searchSubmit: { name: '确认候选或搜索', group: search, keys: ['Enter'] },
  searchBack: { name: '返回上一层', group: search, keys: ['Escape'], tip: '条件为空时也可按退格键' },
  searchHistory: { name: '移除选中的搜索历史', group: search, keys: ['Shift+Delete'] },
} satisfies Record<string, ScopedAction>

export const PREVIEW_ACTIONS = {
  prevImage: { name: '上一张', group: image, keys: ['ArrowLeft', 'ArrowUp', 'PageUp'] },
  nextImage: { name: '下一张', group: image, keys: ['ArrowRight', 'ArrowDown', 'PageDown'] },
  closeImage: { name: '关闭预览', group: image, keys: ['Escape', 'Backspace', 'Delete'] },
  findSubtitle: { name: '查找台词', group: subtitle, keys: SUBTITLE_PREVIEW_KEYS.findSubtitle, tip: '字幕列表有内容时' },
  nextMatch: { name: '下一处匹配', group: subtitle, keys: SUBTITLE_PREVIEW_KEYS.nextMatch, tip: '字幕搜索框内' },
  previousMatch: { name: '上一处匹配', group: subtitle, keys: SUBTITLE_PREVIEW_KEYS.previousMatch, tip: '字幕搜索框内' },
  nextCue: { name: '聚焦下一条台词', group: subtitle, keys: SUBTITLE_PREVIEW_KEYS.nextCue, tip: '仅可跳转的字幕行' },
  previousCue: { name: '聚焦上一条台词', group: subtitle, keys: SUBTITLE_PREVIEW_KEYS.previousCue, tip: '仅可跳转的字幕行' },
  closeSubtitle: { name: '关闭查找或字幕', group: subtitle, keys: SUBTITLE_PREVIEW_KEYS.closeSubtitle, tip: '先关闭查找，再退出面板' },
  closeNfo: { name: '关闭 NFO 预览', group: nfo, keys: ['Escape'] },
  closeVideo: { name: '退出快览', group: video, keys: ['Escape'] },
} satisfies Record<string, ScopedAction>

export const LEGACY_SEARCH_ACTIONS = { all: true, current: true } as const
const alternatePrimaryKey = primaryKey === 'Control' ? 'Meta' : 'Control'
export const LEGACY_SEARCH_KEYS = {
  all: [`${primaryKey}+k`, `${alternatePrimaryKey}+k`],
  current: [`${primaryKey}+Shift+k`, `${alternatePrimaryKey}+Shift+k`],
}

export function isDriveShortcutKey(key: string): boolean {
  return /^(?:Shift\+)?(?:[a-z0-9]|F2)$/i.test(key)
}

function fixedActions(actions: Record<string, ScopedAction>, context: string): Record<string, ScopedAction> {
  return Object.fromEntries(Object.entries(actions).map(([id, action]) => [id, { ...action, context, fixed: true }]))
}

function catalog(actions: Record<string, ScopedAction>): Required<ShortcutsCatalog> {
  return {
    actionMap: actions,
    actionKeyBindings: Object.fromEntries(Object.entries(actions).map(([id, action]) => [id, action.keys])),
  }
}

export const driveCatalog = catalog({
  ...Object.fromEntries(Object.entries(DRIVE_ACTIONS).map(([id, action]) => [id, { ...action, maxShortcuts: 2 }])),
  ...LIST_ACTIONS,
  ...fixedActions(SEARCH_ACTIONS, 'search'),
  legacyAll: { name: '旧版搜索全部', keys: LEGACY_SEARCH_KEYS.all, fixed: true, hidden: true },
  legacyCurrent: { name: '旧版搜索当前目录', keys: LEGACY_SEARCH_KEYS.current, fixed: true, hidden: true },
})
export const previewCatalog = catalog(Object.fromEntries(
  Object.entries(PREVIEW_ACTIONS).map(([id, action]) => [id, { ...action, context: action.group.key }]),
))

export interface DriveShortcutsPreference extends ShortcutsPreference {
  legacy: boolean
}

export function normalizeDriveShortcuts(value: unknown, existing = false): DriveShortcutsPreference {
  const normalized = normalizeShortcutsPreference(value)
  return {
    legacy: typeof value === 'object' && value !== null && 'legacy' in value && typeof value.legacy === 'boolean'
      ? value.legacy
      : existing,
    actionKeyBindings: Object.fromEntries(Object.entries(normalized.actionKeyBindings)
      .filter(([id]) => Object.prototype.hasOwnProperty.call(DRIVE_ACTIONS, id))),
  }
}

export function parseDriveShortcuts(value: unknown): DriveShortcutsPreference | undefined {
  const parsed = parseShortcutsPreference(value)
  if (!parsed || typeof value !== 'object' || value === null || !('scope' in value) || value.scope !== 'drive'
    || !('legacy' in value) || typeof value.legacy !== 'boolean'
    || Object.entries(parsed.actionKeyBindings).some(([id, keys]) =>
      !Object.prototype.hasOwnProperty.call(DRIVE_ACTIONS, id) || keys.some(key => !isDriveShortcutKey(key)))) {
    return
  }
  return { ...parsed, legacy: value.legacy }
}

const PREVIEW_KEY = /^(?:(?:Control|Meta|Alt|Shift)\+)*(?:[a-z0-9]|F2|Space|Enter|Escape|Backspace|Delete|Tab|Arrow(?:Up|Down|Left|Right)|Page(?:Up|Down)|Home|End)$/i

export function isPreviewShortcutKey(id: string, key: string): boolean {
  if (!PREVIEW_KEY.test(key) || new Set(key.toLowerCase().split('+')).size !== key.split('+').length)
    return false
  if (id === 'nextMatch' || id === 'previousMatch')
    return /^(?:Control|Meta|Alt)\+|(?:^|\+)(?:Enter|Escape|Arrow(?:Up|Down|Left|Right)|Page(?:Up|Down)|Home|End|F2)$/i.test(key)
  return true
}

export function normalizePreviewShortcuts(value: unknown): ShortcutsPreference {
  const parsed = normalizeShortcutsPreference(value)
  return { actionKeyBindings: Object.fromEntries(Object.entries(parsed.actionKeyBindings)
    .filter(([id, keys]) => Object.prototype.hasOwnProperty.call(PREVIEW_ACTIONS, id)
      && keys.every(key => isPreviewShortcutKey(id, key)))) }
}

export function parsePreviewShortcuts(value: unknown): ShortcutsPreference | undefined {
  const parsed = parseShortcutsPreference(value)
  if (!parsed || typeof value !== 'object' || value === null || !('scope' in value) || value.scope !== 'preview')
    return
  const normalized = normalizePreviewShortcuts(parsed)
  if (Object.keys(normalized.actionKeyBindings).length === Object.keys(parsed.actionKeyBindings).length)
    return normalized
}
