import type { FileAction } from './FileActionMenu.types'

/** 右键菜单与工具栏共用文件操作顺序和可用性。 */
export function groupFileActions(actions: FileAction[], canImprove: boolean): FileAction[][] {
  return [
    ['top', 'star', 'tag'],
    ['move', ...(canImprove ? ['improve'] : []), 'rename'],
    ['delete'],
  ].map(group => group.flatMap((id) => {
    const action = actions.find(item => item.id === id)
    return action ? [action] : []
  })).filter(group => group.length > 0)
}
