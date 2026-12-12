import { onScopeDispose, shallowReactive, watch } from 'vue'
import { ALL_FILES_LABEL } from '@/constants'
import { drive115 } from '@/utils/drive115Instance'

/** 目录名称属于当前访问；可见结果按父目录去重读取，失活时暂停。 */
export function useDriveFolderNames(active: () => boolean) {
  const folders = shallowReactive(new Map<string, { name: string, path: string }>([
    ['0', { name: ALL_FILES_LABEL, path: ALL_FILES_LABEL }],
  ]))
  const queue = new Set<string>()
  const pending = new Map<string, AbortController>()
  const failed = new Set<string>()
  let disposed = false

  async function load(cid: string, controller: AbortController) {
    try {
      const result = await drive115.file.getFilesWithFallback({
        aid: 1,
        cid,
        show_dir: 1,
        offset: 0,
        limit: 1,
        format: 'json',
      }, controller.signal)
      if (controller.signal.aborted || disposed || !active())
        return
      const path = result.path
      if (!result.state || path?.[path.length - 1]?.cid !== cid || path.some(item => item.cid !== '0' && !item.name))
        throw new Error('目录路径不可用')
      const names: string[] = []
      for (const item of path) {
        const name = item.cid === '0' ? ALL_FILES_LABEL : item.name
        names.push(name)
        folders.set(item.cid, { name, path: names.join(' / ') })
      }
    }
    catch {
      if (!controller.signal.aborted)
        failed.add(cid)
    }
    finally {
      pending.delete(cid)
      if (controller.signal.aborted && !disposed)
        queue.add(cid)
      drain()
    }
  }

  function drain() {
    if (disposed || !active())
      return
    for (const cid of queue) {
      if (pending.size >= 3)
        return
      queue.delete(cid)
      if (folders.has(cid))
        continue
      const controller = new AbortController()
      pending.set(cid, controller)
      void load(cid, controller)
    }
  }

  function resolve(cid: string) {
    if (disposed || !/^\d+$/.test(cid) || folders.has(cid) || pending.has(cid) || failed.has(cid))
      return
    queue.add(cid)
    drain()
  }

  watch(active, (value) => {
    if (value)
      drain()
    else
      pending.forEach(controller => controller.abort())
  }, { flush: 'sync' })
  onScopeDispose(() => {
    disposed = true
    queue.clear()
    pending.forEach(controller => controller.abort())
  })
  return { folders, resolve }
}
