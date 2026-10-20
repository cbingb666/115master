import { Core } from '@115master/drive115'
import { defineStore } from 'pinia'
import { ref, shallowRef } from 'vue'
import { drive115 } from '@/utils/drive115Instance'

export interface Shortcut {
  id: string
  name: string
  sort: string
}

export const useShortcutStore = defineStore('shortcutList', () => {
  const items = shallowRef<Shortcut[]>([])
  const loading = ref(false)
  const error = ref<Core.Drive115Error | null>(null)
  let generation = 0

  async function load() {
    const current = ++generation
    loading.value = true
    error.value = null
    try {
      const res = await drive115.file.getShortcuts()
      if (current !== generation)
        return
      if (!res.state)
        throw new Core.Drive115Error(res.message || '加载快捷入口失败', Core.Drive115ErrorCode.Unknown)
      items.value = res.data.list.map(item => ({
        id: item.file_id,
        name: item.file_name,
        sort: item.sort,
      }))
    }
    catch (cause) {
      if (current !== generation)
        return
      error.value = Core.toDrive115Error(cause)
    }
    finally {
      if (current === generation)
        loading.value = false
    }
  }

  async function set(id: string, active: boolean) {
    const res = await drive115.file.setShortcuts({
      file_id: id,
      op: active ? 'add' : 'delete',
    })
    if (!res.state)
      throw new Core.Drive115Error(res.message || '设置快捷入口失败', Core.Drive115ErrorCode.Unknown)
    await load()
  }

  async function move(source: string, target: string) {
    const from = items.value.findIndex(item => item.id === source)
    const to = items.value.findIndex(item => item.id === target)
    if (from < 0 || to < 0 || from === to)
      return

    const current = items.value
    const next = [...current]
    const [item] = next.splice(from, 1)
    if (!item)
      return
    next.splice(to, 0, item)

    const previous = next[to - 1]
    const following = next[to + 1]
    const sort = previous
      ? following
        ? (Number(previous.sort) + Number(following.sort)) / 2
        : Number(previous.sort) - 0.01
      : Number(following?.sort) + 0.01
    if (!Number.isFinite(sort))
      return

    next[to] = { ...item, sort: String(sort) }
    items.value = next
    error.value = null
    try {
      const res = await drive115.file.sortShortcut({ file_id: source, sort })
      if (!res.state)
        throw new Core.Drive115Error(res.message || '快捷入口排序失败', Core.Drive115ErrorCode.Unknown)
      await load()
    }
    catch (cause) {
      items.value = current
      error.value = Core.toDrive115Error(cause)
    }
  }

  function has(id: string) {
    return items.value.some(item => item.id === id)
  }

  return {
    items,
    loading,
    error,
    load,
    set,
    move,
    has,
  }
})
