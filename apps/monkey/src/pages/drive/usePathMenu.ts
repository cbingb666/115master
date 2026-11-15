import type { Share } from '@115master/drive115'
import { onScopeDispose, shallowRef, watch } from 'vue'
import { drive115 } from '@/utils/drive115Instance'

interface PathMenuTarget {
  cid: string
  parent: string
  previous?: string
  x: number
  y: number
}

type PathMenu = PathMenuTarget & (
  | { status: 'loading' }
  | { status: 'ready', item: Share.Entity.FolderItem }
  | { status: 'error' }
)

/** 路径只含导航信息；每次打开菜单都读取父目录中的完整条目。 */
export function usePathMenu(options: { active: () => boolean, route: () => string }) {
  const menu = shallowRef<PathMenu>()
  let controller: AbortController | undefined

  function close() {
    controller?.abort()
    controller = undefined
    menu.value = undefined
  }

  async function open(target: PathMenuTarget) {
    close()
    if (!options.active())
      return
    const current = new AbortController()
    controller = current
    menu.value = { ...target, status: 'loading' }
    try {
      let offset = 0
      while (!current.signal.aborted) {
        const result = await drive115.file.getFilesWithFallback({
          aid: 1,
          cid: target.parent,
          nf: '1',
          show_dir: 1,
          offset,
          limit: 100,
          format: 'json',
        }, current.signal)
        if (current.signal.aborted)
          return
        if (!result.state)
          throw new Error('读取文件夹信息失败')
        const item = result.data.find((item): item is Share.Entity.FolderItem => item.fc === 0 && item.cid === target.cid)
        if (item) {
          menu.value = { ...target, status: 'ready', item }
          return
        }
        offset += result.data.length
        if (result.data.length === 0 || offset >= result.count)
          break
      }
      throw new Error('未找到文件夹')
    }
    catch {
      if (!current.signal.aborted)
        menu.value = { ...target, status: 'error' }
    }
  }

  watch([options.active, options.route], close, { flush: 'sync' })
  onScopeDispose(close)

  return { menu, open, close }
}
