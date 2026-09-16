import type { Api } from '@115master/drive115'
import { Core } from '@115master/drive115'
import { reactive } from 'vue'
import { drive115 } from '@/utils/drive115Instance'

export interface TorrentDownloadState {
  filename: string
  phase: 'idle' | 'uploading' | 'parsing' | 'ready' | 'submitting'
  error: string
  files: Api.OfflineApi.Res.OfflineTorrentFile[]
  selected: number[]
  savepath: string
  uploaded: string
}

/** 一次弹窗内的种子上传、解析和提交。 */
export function useTorrentDownload() {
  const state = reactive<TorrentDownloadState>({ filename: '', phase: 'idle', error: '', files: [], selected: [], savepath: '', uploaded: '' })
  let file: File | undefined
  let identity: { sha1: string } | undefined
  let hash = ''
  let generation = 0
  let closed = false
  let uncertain = false
  let controller: AbortController | undefined

  function dispose() {
    closed = true
    controller?.abort()
    generation += 1
  }

  function select(value?: File) {
    controller?.abort()
    generation += 1
    file = undefined
    identity = undefined
    hash = ''
    uncertain = false
    Object.assign(state, { filename: '', phase: 'idle', error: '', files: [], selected: [], savepath: '', uploaded: '' })
    if (!value)
      return
    if (!/\.torrent$/i.test(value.name)) {
      state.error = '请选择 .torrent 种子文件'
      return
    }
    if (!value.size) {
      state.error = '不能上传空文件'
      return
    }
    file = value
    state.filename = value.name
  }

  async function prepare(cid: string, destination: string) {
    if (closed || !file || state.phase === 'uploading' || state.phase === 'parsing')
      return
    const current = generation
    const source = file
    controller = new AbortController()
    const signal = controller.signal
    state.error = ''
    try {
      state.phase = 'uploading'
      const user = await drive115.user.getUserAq()
      if (current !== generation)
        return
      if (!user.state || !user.data?.uid)
        throw new Error(user.message || '无法获取账号信息')
      if (!identity) {
        const result = await drive115.upload.upload({ file: source, filename: source.name, userid: String(user.data.uid), target: `U_1_${cid}` }, signal)
        if (current !== generation)
          return
        if (!result.data?.sha1)
          throw new Error('上传结果缺少种子信息，请核对网盘文件后重试')
        identity = { sha1: result.data.sha1 }
        state.uploaded = destination
      }
      state.phase = 'parsing'
      const result = await drive115.offline.getOfflineTorrent(identity)
      if (current !== generation)
        return
      if (!result.state)
        throw new Error(result.message || '种子解析失败')
      if (!result.info_hash || !Array.isArray(result.torrent_filelist_web) || !result.torrent_filelist_web.length)
        throw new Error('种子解析结果缺少文件清单')
      hash = result.info_hash
      state.files = result.torrent_filelist_web
      state.selected = state.files.flatMap((item, index) => item.wanted === 1 ? [index] : [])
      state.savepath = result.torrent_name
      state.phase = 'ready'
    }
    catch (error) {
      if (current !== generation)
        return
      state.error = Core.toResult(Core.toDrive115Error(error)).message
      state.phase = 'idle'
    }
  }

  async function submit(cid: string) {
    if (closed || state.phase !== 'ready')
      return false
    if (!state.selected.length) {
      state.error = '请至少选择一个文件'
      return false
    }
    const name = state.savepath.trim()
    if (!name || name === '.' || name === '..' || /[/\\]/.test(name)) {
      state.error = '请输入有效的文件夹名称，不能包含路径分隔符'
      return false
    }
    state.error = ''
    state.phase = 'submitting'
    const current = generation
    const payload = { info_hash: hash, wanted: state.selected.join(','), savepath: name, wp_path_id: cid }
    let sent = false
    try {
      if (uncertain) {
        let page = 1
        while (true) {
          const tasks = await drive115.offline.getOfflineTaskLists({ page })
          if (current !== generation)
            return false
          if (!tasks.state || !Array.isArray(tasks.tasks) || !Number.isInteger(tasks.page_count) || tasks.page_count < 0)
            throw new Error(tasks.message || '无法核对任务状态，请稍后重试')
          if (tasks.tasks.some(task => task.info_hash.toLowerCase() === hash.toLowerCase())) {
            uncertain = false
            return true
          }
          if (page >= tasks.page_count)
            break
          page += 1
        }
        uncertain = false
      }
      sent = true
      const result = await drive115.offline.postOfflineAddTaskBt(payload)
      sent = false
      if (current !== generation)
        return false
      if (!result.state)
        throw new Error(result.message || '添加 BT 任务失败')
      return true
    }
    catch (error) {
      if (current !== generation)
        return false
      const result = Core.toResult(Core.toDrive115Error(error))
      uncertain ||= sent && result.action !== 'verify' && result.action !== 'relogin'
      state.error = uncertain ? `${result.message}。提交结果未确认，重试前会先核对任务列表。` : result.message
      return false
    }
    finally {
      if (current === generation)
        state.phase = 'ready'
    }
  }

  return { state, select, prepare, submit, dispose }
}
