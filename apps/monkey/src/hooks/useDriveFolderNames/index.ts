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
      const result = await drive115.file.getFileInfo({ cid }, controller.signal)
      if (controller.signal.aborted || disposed || !active())
        return
      if (!result.state || !result.data || result.data.file_category === 1)
        throw new Error('目录名称不可用')
      const paths = (result.data.paths ?? []).map(item =>
        item.file_id === '0' ? { ...item, file_name: ALL_FILES_LABEL } : item,
      )
      const name = result.data.file_name || paths.find(item => item.file_id === cid)?.file_name
      if (!name)
        throw new Error('目录名称不可用')
      const complete = paths.some(item => item.file_id === cid) ? paths : [...paths, { file_id: cid, file_name: name }]
      complete.forEach((item, index) => folders.set(item.file_id, {
        name: item.file_name,
        path: complete.slice(0, index + 1).map(item => item.file_name).join(' / '),
      }))
    }
    catch {
      // 辅助名称读取失败不阻断结果，UI 保留可定位的目录 ID。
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
