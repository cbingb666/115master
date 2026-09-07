import type { Share } from '@115master/drive115'
import { Core } from '@115master/drive115'
import { useDocumentVisibility, useStorage } from '@vueuse/core'
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { drive115 } from '@/utils/drive115Instance'

export type RecycleOperation = 'restore' | 'delete' | 'clear'
export type SecurityKeyState = 'checking' | 'ready' | 'setup' | 'reset' | 'error'

export function useRecycle() {
  const items = shallowRef<Share.Entity.RbItem[]>([])
  const error = shallowRef<Error>()
  const loading = ref(false)
  const total = ref(0)
  const page = ref(1)
  const size = useStorage('115Master_recycle_size', 30)
  const view = useStorage<'list' | 'card'>('115Master_recycle_view', 'list')
  const mode = useStorage<'pagination' | 'infinite'>('115Master_recycle_mode', 'pagination')
  const asc = ref<0 | 1>(0)
  const loaded = ref(1)
  const loadingMore = ref(false)
  const moreError = shallowRef<Error>()
  const ended = ref(false)
  const hasMore = computed(() => !ended.value && items.value.length < total.value)
  const selected = ref(new Set<string>())
  const pending = shallowRef(new Map<string, Share.Entity.RbItem>())
  const display = computed(() => items.value.map(item => pending.value.get(item.id) ?? item))
  const eligible = computed(() => display.value.filter(item => item.status === '0'))
  const busy = ref(false)
  const notice = ref('')
  const failure = ref('')
  const restoring = computed(() => pending.value.size > 0)
  const expired = ref(false)
  const uncertain = ref(false)
  const visibility = useDocumentVisibility()
  const controllers = new Set<AbortController>()
  const reported = new WeakSet<Error>()
  let generation = 0
  let started = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  let disposed = false
  let checking = false

  async function request<T>(send: (signal: AbortSignal) => Promise<Core.Drive115Response<T>>) {
    const controller = new AbortController()
    controllers.add(controller)
    const timeout = setTimeout(() => controller.abort(new DOMException('请求超时', 'TimeoutError')), 30_000)
    try {
      const result = await send(controller.signal)
      if (!result.state) {
        const fault = new Core.Drive115Error(result.message || '操作失败，请重试。', result.code)
        reported.add(fault)
        throw fault
      }
      return result
    }
    finally {
      clearTimeout(timeout)
      controllers.delete(controller)
    }
  }

  function read(offset: number, limit = size.value, order = asc.value) {
    return request(signal => drive115.file.getRbList({ aid: 7, offset, limit, o: 'dtime', asc: order }, signal))
  }

  function observe(data: Share.Entity.RbItem[], complete = false) {
    const next = new Map(pending.value)
    const ids = new Set(data.map(item => item.id))
    if (complete) {
      next.forEach((_, id) => {
        if (!ids.has(id))
          next.delete(id)
      })
    }
    data.forEach((item) => {
      if (item.status === '-1')
        next.set(item.id, item)
      if (item.status === '0')
        next.delete(item.id)
    })
    pending.value = next
    if (next.size)
      started ||= Date.now()
  }

  /** 翻页不代表还原完成。跨批次保留时间组之前的锚点，确认分页未跳过条目后才认可缺席。 */
  async function checkPending() {
    if (checking || !restoring.value)
      return
    const visible = new Set(items.value.map(item => item.id))
    const targets = new Map([...pending.value].filter(([id]) => !visible.has(id)))
    if (!targets.size)
      return
    checking = true
    const seen = new Set<string>()
    let offset = 0
    let count: number | undefined
    let anchor: Share.Entity.RbItem | undefined
    try {
      while (visibility.value === 'visible' && Date.now() - started < 60_000) {
        if (disposed)
          return
        const result = await read(offset, 1000, 0)
        if (disposed)
          return
        count ??= Number(result.count)
        if (Number(result.count) !== count || (anchor && (result.data[0]?.id !== anchor.id || result.data[0]?.dtime !== anchor.dtime)))
          return
        if (result.data.some((item, index) => !Number.isFinite(Number(item.dtime)) || (index > 0 && Number(item.dtime) > Number(result.data[index - 1]!.dtime))))
          return
        const next = new Map(pending.value)
        result.data.forEach((item) => {
          seen.add(item.id)
          // 并发刷新若已更新这个任务，旧扫描不得覆盖较新的观测。
          if (targets.get(item.id) !== next.get(item.id))
            return
          if (item.status === '-1')
            next.set(item.id, item)
          if (item.status === '0')
            next.delete(item.id)
        })
        const complete = offset + result.data.length === count
        if (complete) {
          targets.forEach((item, id) => {
            if (!seen.has(id) && next.get(id) === item)
              next.delete(id)
          })
        }
        pending.value = next
        if (complete || [...targets.keys()].every(id => seen.has(id)))
          return
        /** 整个末尾时间组留给下一批，并带上前一个时间组的锚点，避免同秒排序变化漏项。 */
        const overlap = result.data.findIndex(item => item.dtime === result.data[result.data.length - 1]?.dtime) - 1
        if (overlap <= 0)
          return
        anchor = result.data[overlap]
        offset += overlap
      }
    }
    catch {
      // 无法核实时继续保留清空保护；现有一分钟跟进窗口与手动刷新负责重试。
    }
    finally {
      checking = false
    }
  }

  async function refresh() {
    const token = ++generation
    loading.value = true
    loadingMore.value = false
    moreError.value = undefined
    error.value = undefined
    try {
      const results = await Promise.all(Array.from({ length: mode.value === 'infinite' ? loaded.value : 1 }, (_, index) =>
        read((mode.value === 'infinite' ? index : page.value - 1) * size.value)))
      if (token !== generation)
        return
      items.value = [...new Map(results.flatMap(result => result.data).map(item => [item.id, item])).values()]
      total.value = Number(results[0]?.count ?? 0)
      observe(items.value, results.length === 1 && items.value.length === total.value)
      void checkPending()
      ended.value = results[results.length - 1]?.data.length === 0
      const last = Math.max(1, Math.ceil(total.value / size.value))
      if (mode.value === 'pagination' && page.value > last) {
        page.value = last
        return true
      }
      uncertain.value = false
      return true
    }
    catch (cause) {
      if (token === generation)
        error.value = Core.toDrive115Error(cause)
      return false
    }
    finally {
      if (token === generation)
        loading.value = false
    }
  }

  function follow() {
    clearTimeout(timer)
    if (disposed)
      return
    if (!restoring.value) {
      started = 0
      expired.value = false
      return
    }
    started ||= Date.now()
    const remaining = 60_000 - (Date.now() - started)
    if (remaining <= 0) {
      expired.value = true
      return
    }
    if (visibility.value !== 'visible')
      return
    timer = setTimeout(async () => {
      if (Date.now() - started < 60_000 && !busy.value && !loading.value)
        await refresh()
      follow()
    }, Math.min(5000, remaining))
  }

  async function reload() {
    const verifying = uncertain.value
    clear()
    clearTimeout(timer)
    started = 0
    expired.value = false
    const updated = await refresh()
    if (updated && verifying) {
      failure.value = ''
      notice.value = '列表已刷新，请核对操作结果。'
    }
    follow()
  }

  async function loadMore() {
    if (mode.value !== 'infinite' || !hasMore.value || loading.value || loadingMore.value)
      return
    const token = generation
    loadingMore.value = true
    moreError.value = undefined
    try {
      const result = await read(loaded.value * size.value)
      if (token !== generation)
        return
      loaded.value++
      items.value = [...new Map([...items.value, ...result.data].map(item => [item.id, item])).values()]
      total.value = Number(result.count)
      observe(result.data)
      ended.value = result.data.length === 0
    }
    catch (cause) {
      if (token === generation)
        moreError.value = Core.toDrive115Error(cause)
    }
    finally {
      if (token === generation)
        loadingMore.value = false
    }
  }

  function clear() {
    selected.value = new Set()
  }

  function toggle(item: Share.Entity.RbItem, checked: boolean) {
    if (item.status !== '0' || pending.value.has(item.id))
      return
    if (checked) {
      selected.value.add(item.id)
      return
    }
    selected.value.delete(item.id)
  }

  function changeSize(value: number) {
    page.value = 1
    size.value = value
  }

  function changeMode(value: 'pagination' | 'infinite') {
    page.value = 1
    mode.value = value
  }

  function changeSort(value: 0 | 1) {
    page.value = 1
    asc.value = value
  }

  async function checkSecurity(): Promise<{ state: SecurityKeyState, error?: string }> {
    try {
      const result = await request(signal => drive115.user.getSecurityKeyStatus(signal))
      if (result.data?.is_set === false || result.data?.is_set === 0)
        return { state: 'setup' }
      if (result.data?.is_new === true || result.data?.is_new === 1)
        return { state: 'ready' }
      if (result.data?.is_new === false || result.data?.is_new === 0)
        return { state: 'reset' }
      throw new Error('无法确认安全密钥状态，请重试。')
    }
    catch (cause) {
      return { state: 'error', error: Core.toDrive115Error(cause).message }
    }
  }

  async function submit(operation: RecycleOperation, ids: string[], password = ''): Promise<'success' | 'failed' | 'unknown'> {
    if (busy.value || uncertain.value || (operation !== 'clear' && ids.length === 0))
      return 'failed'
    if (ids.some(id => !eligible.value.some(item => item.id === id))) {
      failure.value = '所选条目已变化，请重新选择。'
      return 'failed'
    }
    if (operation === 'clear' && (restoring.value || total.value === 0))
      return 'failed'
    if (operation !== 'restore' && !/^\d{6}$/.test(password)) {
      failure.value = '请输入 6 位数字安全密钥。'
      return 'failed'
    }
    busy.value = true
    failure.value = ''
    notice.value = ''
    try {
      const params = Object.fromEntries(ids.map((id, index) => [`rid[${index}]`, id]))
      const send = {
        restore: (signal: AbortSignal) => drive115.file.restoreRbFiles(params, signal),
        delete: (signal: AbortSignal) => drive115.file.cleanRbFiles({ ...params, password }, signal),
        clear: (signal: AbortSignal) => drive115.file.cleanAllRbFiles({ password }, signal),
      }
      await request(send[operation])
      clear()
      await refresh()
      notice.value = { restore: '还原请求已提交', delete: '已彻底删除所选条目', clear: '已清空回收站' }[operation]
      return 'success'
    }
    catch (cause) {
      if (disposed)
        return 'unknown'
      const fault = Core.toDrive115Error(cause)
      const rejected = reported.has(fault) || fault.action === 'relogin' || fault.action === 'verify'
      failure.value = fault.message
      if (!rejected) {
        uncertain.value = true
        failure.value = '操作结果尚未确认，请核对列表后重试。'
      }
      // 整体失败也可能已处理部分条目；核对完成前仍保持提交锁。
      if (await refresh() === false) {
        uncertain.value = true
        failure.value = `${rejected ? `${fault.message}。` : ''}操作结果尚未确认，刷新失败，请重试刷新。`
      }
      return rejected ? 'failed' : 'unknown'
    }
    finally {
      busy.value = false
    }
  }

  watch([page, size, mode, asc], () => {
    clear()
    loaded.value = 1
    items.value = []
    window.scrollTo({ top: 0, behavior: 'auto' })
    void refresh()
  })
  watch(eligible, (items) => {
    const ids = new Set(items.map(item => item.id))
    selected.value = new Set([...selected.value].filter(id => ids.has(id)))
  })
  watch([restoring, visibility], follow)
  onMounted(refresh)
  onBeforeUnmount(() => {
    disposed = true
    generation++
    clearTimeout(timer)
    controllers.forEach(controller => controller.abort())
  })

  return { items: display, total, error, loading, refresh, reload, page, size, view, mode, asc, selected, eligible, clear, toggle, changeSize, changeMode, changeSort, loadMore, loadingMore, moreError, hasMore, busy, notice, failure, restoring, expired, uncertain, checkSecurity, submit }
}
