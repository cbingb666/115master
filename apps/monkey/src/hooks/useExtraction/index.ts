import type { Api, Drive115 } from '@115master/drive115'
import { reactive } from 'vue'

type ExtractFile = Api.ExtractApi.Res.ExtractFileItem
type ExtractClient = Pick<Drive115['extract'], 'getExtractStatus' | 'startExtract' | 'getExtractInfo' | 'addExtractFile' | 'getAddExtractProgress'>

export function extractKey(item: ExtractFile) {
  return `${item.file_category}:${item.file_name}`
}

function checked<T extends { state: boolean, message: string }>(response: T): T {
  if (!response.state)
    throw new Error(response.message || '操作失败，请稍后重试')
  return response
}

export interface ExtractionState {
  phase: 'idle' | 'checking' | 'extracting' | 'password' | 'ready' | 'saving' | 'done' | 'error' | 'closed'
  progress: number
  items: ExtractFile[]
  path: string[]
  selected: Set<string>
  loading: boolean
  more: boolean
  error: string
  retryable: boolean
}

/** 一个压缩包窗口拥有一个流程；API 是唯一的外部依赖。 */
export function createExtraction(api: ExtractClient, pickCode: string) {
  const state = reactive<ExtractionState>({
    phase: 'idle',
    progress: 0,
    items: [],
    path: [],
    selected: new Set(),
    loading: false,
    more: false,
    error: '',
    retryable: false,
  })
  let timer: ReturnType<typeof setTimeout> | undefined
  let generation = 0
  let marker = ''
  let deadline = 0
  let resume: (() => Promise<void>) | undefined

  function fail(cause: unknown, recover: (() => Promise<void>) | undefined, token: number) {
    if (token !== generation)
      return
    clearTimeout(timer)
    state.error = cause instanceof Error ? cause.message : '操作失败，请稍后重试'
    state.retryable = !!recover
    resume = recover
    if (state.phase === 'checking' || state.phase === 'extracting')
      state.phase = 'error'
  }

  async function retry() {
    if (!state.error || !resume || state.phase === 'closed')
      return
    const recover = resume
    resume = undefined
    state.error = ''
    state.retryable = false
    await recover()
  }

  function close() {
    generation++
    clearTimeout(timer)
    resume = undefined
    state.loading = false
    state.phase = 'closed'
  }

  async function listing(append: boolean) {
    const token = generation
    state.loading = true
    state.error = ''
    try {
      const response = checked(await api.getExtractInfo({
        pick_code: pickCode,
        paths: '文件',
        file_name: state.path.join('/'),
        page_count: 100,
        next_marker: append ? marker : '',
      }))
      if (token !== generation)
        return
      state.items = append ? [...state.items, ...response.data.list] : response.data.list
      marker = response.data.next_marker
      state.more = response.data.has_file === 'true' && !!marker
    }
    catch (cause) {
      fail(cause, () => listing(append), token)
    }
    finally {
      if (token === generation)
        state.loading = false
    }
  }

  async function browse(path: string[]) {
    if (state.phase !== 'ready')
      return
    generation++
    resume = undefined
    state.retryable = false
    state.path = [...path]
    state.items = []
    state.selected.clear()
    state.more = false
    await listing(false)
  }

  async function loadMore() {
    if (state.phase === 'ready' && state.more && !state.loading)
      await listing(true)
  }

  function toggle(item: ExtractFile) {
    if (state.phase !== 'ready' || state.loading || !state.items.some(file => extractKey(file) === extractKey(item)))
      return
    const key = extractKey(item)
    if (state.selected.has(key)) {
      state.selected.delete(key)
      return
    }
    state.selected.add(key)
  }

  function selectAll() {
    if (state.phase !== 'ready' || state.loading)
      return
    state.selected = state.selected.size === state.items.length
      ? new Set()
      : new Set(state.items.map(extractKey))
  }

  async function update(status: number, progress: number, token: number, launch = false): Promise<void> {
    if (token !== generation)
      return
    state.progress = progress
    if (status === 6) {
      state.phase = 'password'
      return
    }
    if (status === 0 && launch) {
      const response = checked(await api.startExtract({ pick_code: pickCode }))
      return update(response.data.unzip_status, 0, token)
    }
    if (status === 4) {
      state.phase = 'ready'
      return browse([])
    }
    if (status !== 0 && status !== 1) {
      state.phase = 'error'
      const messages: Record<number, string> = {
        2: '压缩包异常，无法解压',
        3: '解压失败，请重试',
        7: '不支持此压缩格式',
      }
      fail(new Error(messages[status] ?? `未知解压状态（${status}）`), status === 3 ? () => push() : undefined, token)
      return
    }
    state.phase = 'extracting'
    timer = setTimeout(() => void poll(token), 2000)
  }

  async function poll(token: number, launch = false) {
    try {
      if (Date.now() >= deadline)
        throw new Error('解压进度查询超时，可重试查询')
      const response = checked(await api.getExtractStatus(pickCode))
      await update(response.data.extract_status.unzip_status, response.data.extract_status.progress, token, launch)
    }
    catch (cause) {
      fail(cause, start, token)
    }
  }

  async function start() {
    if (state.phase !== 'idle' && state.phase !== 'error')
      return
    const token = ++generation
    deadline = Date.now() + 5 * 60 * 1000
    state.phase = 'checking'
    state.error = ''
    await poll(token, true)
  }

  async function unlock(secret: string) {
    if (state.phase !== 'password' || !secret)
      return
    await push(secret)
  }

  async function push(secret?: string) {
    const token = ++generation
    deadline = Date.now() + 5 * 60 * 1000
    state.phase = 'checking'
    state.error = ''
    try {
      const response = await api.startExtract({ pick_code: pickCode, ...(secret === undefined ? {} : { secret }) })
      if (!response.state)
        throw new Error(response.message || '密码验证失败')
      await update(response.data.unzip_status, 0, token)
    }
    catch (cause) {
      if (token !== generation)
        return
      if (secret !== undefined)
        state.phase = 'password'
      fail(cause, secret === undefined ? start : undefined, token)
    }
  }

  async function saving(id: string, token: number): Promise<void> {
    try {
      if (Date.now() >= deadline)
        throw new Error('保存进度查询超时，可重试查询原任务')
      const response = await api.getAddExtractProgress({ extract_id: id })
      if (!response.state)
        throw new Error(response.message || '保存进度查询失败')
      if (token !== generation)
        return
      state.progress = response.data.percent
      if (state.progress >= 100) {
        state.phase = 'done'
        return
      }
      timer = setTimeout(() => void saving(id, token), 2000)
    }
    catch (cause) {
      fail(cause, () => {
        deadline = Date.now() + 5 * 60 * 1000
        return saving(id, token)
      }, token)
    }
  }

  async function save(cid: string, source?: { path: string[], items: ExtractFile[] }) {
    if (state.phase !== 'ready' || state.loading || !(source?.items ?? state.items).length)
      return
    const all = !source && !state.selected.size
    const version = generation
    if (all) {
      while (state.more) {
        await listing(true)
        if (version !== generation || state.error)
          return
      }
    }
    const selected = source?.items ?? (all ? state.items : state.items.filter(item => state.selected.has(extractKey(item))))
    const token = ++generation
    deadline = Date.now() + 5 * 60 * 1000
    state.phase = 'saving'
    state.progress = 0
    state.error = ''
    let rejected = false
    try {
      const response = await api.addExtractFile({
        pick_code: pickCode,
        paths: ['文件', ...(source?.path ?? state.path)].join('/'),
        to_pid: cid,
        extract_file: selected.filter(item => item.file_category === 1).map(item => item.file_name),
        extract_dir: selected.filter(item => item.file_category === 0).map(item => item.file_name),
      })
      if (token !== generation)
        return
      rejected = !response.state
      checked(response)
      if (!response.data.extract_id)
        throw new Error('未收到保存任务编号')
      await saving(response.data.extract_id, token)
    }
    catch (cause) {
      if (token !== generation)
        return
      if (rejected) {
        state.phase = 'ready'
        fail(cause, () => save(cid, source), token)
        return
      }
      fail(new Error(`保存结果尚未确认，请刷新目标目录确认${cause instanceof Error ? `：${cause.message}` : ''}`), undefined, token)
    }
  }

  return { state, start, unlock, browse, loadMore, toggle, selectAll, save, retry, close }
}
