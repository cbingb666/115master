import type { Drive115Deps, Share } from '@115master/drive115'
import type { IRequest } from '@115master/shared'
import type { MockNode, MockWorld } from './world'
import { Api, Core, Crypto115, Drive115 } from '@115master/drive115'
import { createMockRecent } from './recent'
import { defaultMockVideoMetadata } from './world'

function success<T extends object>(data: T) {
  return { ...data, state: true, code: 0, message: '' }
}
function values(input: object, prefix: string) {
  return Object.entries(input).filter(([key]) => key.startsWith(`${prefix}[`) || key === prefix).flatMap(([, value]) => typeof value === 'string' ? [value] : [])
}
function ids(input: object, prefix: string) {
  return values(input, prefix).flatMap(value => value.split(','))
}
export function createMockDrive115(world: MockWorld, onError?: Drive115Deps['onError']) {
  const reject: IRequest['request'] = async (url) => {
    throw new Core.Drive115Error(`本地演示尚未实现此请求: ${new URL(url).pathname}`, Core.Drive115ErrorCode.Unknown)
  }
  const request: IRequest = { request: reject, get: reject, post: reject }
  const api = new Drive115({ fetchRequest: request, proApiRequest: request, crypto115: new Crypto115(), onError, allowFileFallback: () => false, allowDownloadFallback: () => false })
  async function perform<T>(read: () => T, signal?: AbortSignal, fail = false, silentGlobalError = false): Promise<T> {
    signal?.throwIfAborted()
    try {
      if (world.scenario === 'slow') {
        await new Promise<void>((resolve, reject) => {
          let timer: ReturnType<typeof setTimeout>
          const cancel = () => {
            clearTimeout(timer)
            reject(signal?.reason ?? new DOMException('请求已取消', 'AbortError'))
          }
          timer = setTimeout(() => {
            signal?.removeEventListener('abort', cancel)
            resolve()
          }, 1200)
          signal?.addEventListener('abort', cancel, { once: true })
        })
      }
      signal?.throwIfAborted()
      if (!world.authenticated)
        throw new Core.Drive115Error('本地会话已过期，请使用演示登录', Core.Drive115ErrorCode.SessionExpired)
      if (fail && world.scenario === 'error')
        throw new Core.Drive115Error('本地错误场景：文件服务暂时不可用', Core.Drive115ErrorCode.NetworkError, { retryable: true })
      return read()
    }
    catch (cause) {
      if (signal?.aborted)
        throw signal.reason ?? cause
      const error = Core.toDrive115Error(cause)
      if (!silentGlobalError)
        await onError?.(Core.toResult(error))
      throw error
    }
  }
  api.user.getUserAq = (_, options) => perform(() => success({ state: true, data: {
    uid: 100000001,
    uname: '本地演示账户',
    gender: '',
    location_birth: '',
    location: '',
    blood_type: '',
    birthday: '',
    vip: { is_vip: true, is_global_vip: false, is_forever: false, vip: true, desc: '本地演示会员', expire: '1893456000', expire_str: '2030-01-01', mark: 1, mark3: 1 },
    face: { face_l: '/mock-assets/avatar.svg', face_m: '/mock-assets/avatar.svg', face_s: '/mock-assets/avatar.svg' },
    lianghao: 0,
    daren: 0,
    level: { rank: 0, space_rank: 1, rank_score: 0 },
  } } satisfies Api.UserApi.Res.UserAq), options?.signal, false, options?.silentGlobalError)
  api.user.getSecurityKeyStatus = () => perform(() => success({ data: { is_new: false, is_set: false } }))
  const recent = createMockRecent(world)
  api.user.getRecentPrivacy = signal => perform(() => {
    const state = recent.scenario
    return state === 'disabled' || state === 'hidden' || state === 'expired' || state === 'unknown' ? state : 'enabled'
  }, signal)
  api.file.getVideoHistory = ({ offset, limit }, signal) => perform(() => success({ data: recent.page(offset, limit) }), signal, true)
  api.file.deleteVideoHistory = (eventIds, signal) => perform(() => {
    recent.remove(eventIds)
    return success({})
  }, signal, true)
  api.auth.login = async () => {
    world.authenticated = true
    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href)
      if (url.searchParams.get('scenario') === 'expired') {
        url.searchParams.delete('scenario')
        window.history.replaceState(null, '', url)
      }
    }
    return { kind: 'success', code: 0, message: '已进入本地演示', userId: '100000001', userName: '本地演示账户', raw: {} }
  }
  api.auth.loginQrcode = () => api.auth.login({ account: '', password: '' })
  api.auth.getQrcodeToken = async () => ({ uid: 'local-demo', time: '0', sign: 'local-demo', qrcode: '/mock-assets/avatar.svg' })
  api.auth.getQrcodeImage = () => '/mock-assets/avatar.svg'
  api.auth.getQrcodeStatus = async () => ({ status: 0, code: 0, message: '使用本地账户登录即可继续，无需真实凭据' })
  api.auth.logout = async () => {
    world.authenticated = false
  }
  api.file.getFiles = (params, signal) => perform(() => success(world.list(params)), signal, true)
  api.file.getFilesWithFallback = api.file.getFiles
  api.file.apsGetNatsortFiles = params => api.file.getFiles(params)
  api.file.searchFiles = (params, signal) => perform(() => success(world.list(params, true)), signal, true)
  api.file.getPlaylist = (cid, offset = 0) => api.file.getFiles({ aid: 1, cid, offset, limit: 1150, show_dir: 0, type: 4, cur: 1 })
  api.file.getFileInfo = (params, signal) => perform(() => {
    const node = world.get(params.cid)
    const descendants = [...world.nodes.values()].filter(child => world.isWithin(child, node.id) && !world.isDeleted(child))
    return success({ data: { file_id: node.id, parent_id: node.parentId, availability_state: world.isDeleted(node) ? 1 : 0, file_name: node.name, file_category: node.kind === 'file' ? 1 : 0, file_size: node.kind === 'file' ? node.size : descendants.reduce((sum, child) => sum + (child.kind === 'file' ? child.size : 0), 0), count: descendants.filter(child => child.kind === 'file').length, folder_count: descendants.filter(child => child.kind === 'folder').length, ptime: node.created, utime: node.modified, pick_code: node.kind === 'file' ? node.pickcode : '', sha1: node.kind === 'file' ? node.sha1 : '', score: node.score, paths: world.path(node.parentId).map(path => ({ file_id: path.cid, file_name: path.name })) } })
  }, signal)
  api.file.addFolder = params => perform(() => success({ cid: world.addFolder(params.pid, params.cname) }))
  api.file.batchRenameFiles = params => perform(() => {
    if (params.fid && params.file_name)
      world.rename(params.fid, params.file_name)
    Object.entries(params).forEach(([key, name]) => {
      const id = /^files_new_name\[(\d+)\]$/.exec(key)?.[1]
      if (id && typeof name === 'string')
        world.rename(id, name)
    })
    return success({})
  })
  api.file.moveFiles = params => perform(() => {
    world.move(ids(params, 'fid'), params.pid)
    return success({})
  })
  api.file.getFilesMoveProgress = () => perform(() => success({ progress: 100 }))
  api.file.deleteFiles = params => perform(() => {
    ids(params, 'fid').forEach(id => world.get(id).deleted = Math.floor(Date.now() / 1000))
    return success({ errno: '0' })
  })
  api.file.restoreRbFiles = params => perform(() => {
    world.restore(ids(params, 'rid'))
    return success({ errno: '0' })
  })
  api.file.cleanRbFiles = params => perform(() => {
    world.remove(ids(params, 'rid'))
    return success({ errno: '0' })
  })
  api.file.cleanAllRbFiles = () => perform(() => {
    world.remove([...world.nodes.values()].filter(node => node.deleted !== null).map(node => node.id))
    return success({ errno: '0' })
  })
  api.file.getRbList = params => perform(() => {
    const nodes = [...world.nodes.values()].filter(node => node.deleted !== null)
    const offset = params.offset ?? 0
    const limit = params.limit ?? 30
    const data = nodes.slice(offset, offset + limit).map((node): Share.Entity.RbItem => {
      const { ico, iv, u } = world.item(node)
      return {
        id: node.id,
        file_name: node.name,
        type: node.kind === 'file' ? '1' : '2',
        file_size: String(node.kind === 'file' ? node.size : 0),
        dtime: String(node.deleted),
        status: '0',
        cid: Number(node.parentId),
        parent_name: world.nodes.get(node.parentId)?.name ?? '全部文件',
        ico,
        iv,
        u,
      }
    })
    return success({ error: '', count: String(nodes.length), rb_pass: 0, offset, page_size: limit, order: params.o ?? 'user_utime', is_asc: params.asc ?? 0, data })
  }, undefined, true)
  api.file.getRbInfo = params => perform(() => {
    const node = world.get(params.rid)
    return success({ data: { file_name: node.name, file_size: String(node.kind === 'file' ? node.size : 0) } })
  })
  api.file.starFiles = params => perform(() => {
    (Array.isArray(params.file_id) ? params.file_id : params.file_id.split(',')).forEach(id => world.get(id).starred = params.star === '1')
    return success({})
  })
  api.file.topFiles = params => perform(() => {
    params.file_id.split(',').forEach(id => world.get(id).top = params.top === 1)
    return success({})
  })
  api.file.scoreFiles = (params, signal) => perform(() => {
    const fileIds = (Array.isArray(params.file_id) ? params.file_id : [params.file_id])
      .flatMap(value => value.split(','))
      .map(id => id.trim())
      .filter(Boolean)
    fileIds.forEach(id => world.get(id).score = params.score)
    return success({})
  }, signal)
  api.file.setFilesOrder = () => perform(() => success({}))
  api.file.getShortcuts = (params = {}) => perform(() => success({ data: { list: [...world.shortcuts].sort(([, a], [, b]) => b - a).flatMap(([id, sort]) => {
    const node = world.nodes.get(id)
    return node && !world.isDeleted(node) ? [{ file_id: id, file_name: node.name, sort: String(sort) }] : []
  }).slice(params.offset ?? 0, (params.offset ?? 0) + (params.limit ?? 115)) } }))
  api.file.setShortcuts = params => perform(() => {
    for (const id of params.file_id.split(',')) {
      if (params.op === 'delete')
        world.shortcuts.delete(id)
      else if (!world.shortcuts.has(id))
        world.shortcuts.set(id, Math.min(0, ...world.shortcuts.values()) - 1)
    }
    return success({})
  })
  api.file.sortShortcut = ({ file_id, sort }) => perform(() => {
    if (world.shortcuts.has(file_id))
      world.shortcuts.set(file_id, sort)
    return success({})
  })
  api.file.topShortcut = () => perform(() => success({}))
  api.file.getMoveTargets = () => perform(() => success({ data: { total: 0, list: [] } }))
  api.file.getFilesIndexInfo = () => perform(() => success({ data: { space_info: { all_remain: { size: 1024 ** 4, size_format: '1 TB' }, all_use: { size: 1024 ** 3, size_format: '1 GB' }, all_total: { size: 1024 ** 4 + 1024 ** 3, size_format: '1 TB' } } } }))
  const history = (pickcode: string) => {
    const node = world.byPickcode(pickcode)
    return success({ data: { add_time: recent.stamps.get(pickcode) ?? node.created, category: 1, file_name: node.name, hash: node.sha1, pick_code: pickcode, thumb: '/mock-assets/demo.svg', time: world.history.get(pickcode) ?? 0 } })
  }
  api.file.getFilesHistory = params => perform(() => history(params.pick_code))
  api.file.updateFilesHistory = params => perform(() => {
    world.history.set(params.pick_code, params.time)
    recent.stamps.set(params.pick_code, Math.floor(Date.now() / 1000))
    return history(params.pick_code)
  })
  api.file.getMoviesSubtitle = params => perform(() => {
    const list = world.subtitles(params.pickcode)
    return success({ data: { autoload: list[0] ?? null, list } })
  })
  const labelsWithCounts = () => [...world.tags.values()].map(label => ({
    ...label,
    file_count: [...world.nodes.values()].filter(node => node.kind === 'file' && !world.isDeleted(node) && node.labels.includes(label.id)).length,
  }))
  api.tag.getLabels = params => perform(() => {
    const labels = labelsWithCounts()
    return success({ data: { total: labels.length, list: labels.slice(params.offset, params.offset + params.limit), sort: params.sort ?? 'sort', order: params.order ?? 'asc' } })
  })
  api.tag.searchLabels = params => perform(() => {
    const labels = labelsWithCounts().filter(label => label.name.includes(params.keyword))
    return success({ data: { total: labels.length, list: labels.slice(params.offset, params.offset + params.limit) } })
  })
  api.tag.addLabels = labels => perform(() => success({ data: labels.map((label) => {
    const id = world.id()
    const item = { id, name: label.name, color: label.color ?? '#2670FC', sort: id, create_time: Math.floor(Date.now() / 1000), update_time: Math.floor(Date.now() / 1000) }
    world.tags.set(id, item)
    return item
  }) }))
  api.tag.editLabel = params => perform(() => {
    const tag = world.tags.get(params.id)
    if (!tag)
      throw new Error('标签不存在')
    Object.assign(tag, params)
    return success({})
  })
  api.tag.deleteLabel = params => perform(() => {
    world.tags.delete(params.id)
    world.nodes.forEach(node => node.labels = node.labels.filter(id => id !== params.id))
    return success({})
  })
  api.tag.setFileLabels = (id, labels = []) => perform(() => {
    world.get(id).labels = labels.filter(id => world.tags.has(id))
    return success({})
  })
  api.tag.clearFileLabels = id => api.tag.setFileLabels(id, [])
  api.tag.setLabelOrder = () => perform(() => success({}))
  api.tag.getFilesByLabel = params => perform(() => {
    const files = world.list({ ...params, aid: params.aid ?? 1, search_value: '' }, true)
    return success({ ...files, data: files.data.map(item => ({ ...item })) })
  })
  function download(pickcode: string) {
    const node = world.byPickcode(pickcode)
    return { file_id: node.id, file_size: node.size, sha1: node.sha1, url: { url: node.url } }
  }
  api.video.webApiFilesDownload = (pickcode, signal) => perform(() => download(pickcode), signal)
  api.video.proPostAppChromeDownurl = pickcode => perform(() => download(pickcode))
  api.video.getFileDownloadUrl = pickcode => perform(() => download(pickcode))
  api.video.getFilesVideo = (params, signal) => perform(() => {
    const node = world.byPickcode(params.pickcode)
    const { height, width, duration } = node.video ?? defaultMockVideoMetadata
    const hls = node.video?.hls
    return success({
      inlay_power: 0,
      video_push_state: world.transcodePushed.has(node.id),
      download_url: [node.url],
      file_status: hls ? 1 : 0,
      thumb_url: '/mock-assets/demo.svg',
      height,
      width,
      video_url: hls ? node.url : '',
      video_url_demo: hls ? node.url : '',
      definition_list: hls ? { 1: `${hls.quality}P` } : undefined,
      multitrack_list: [],
      play_long: duration,
      subtitle_info: [],
      outline_info: [],
      pick_code: node.pickcode,
      file_name: node.name,
      file_size: String(node.size),
      parent_id: node.parentId,
      file_id: node.id,
      is_mark: node.starred ? '1' : '0',
      sha1: node.sha1,
      audio_list: '',
      user_def: 0,
      user_rotate: 0,
      user_turn: 0,
    })
  }, signal)
  api.video.getTranscodeCandidates = (params, signal) => perform(() => {
    const node = world.byPickcode(params.pick_code)
    const candidates = [...world.nodes.values()]
      .filter(candidate =>
        candidate.kind === 'file'
        && !world.isDeleted(candidate)
        && candidate.parentId === node.parentId
        && world.item(candidate).iv === 1
        && !candidate.video?.hls
        && !world.transcodePushed.has(candidate.id),
      )
      .map(candidate => candidate.id)
    return success({
      count: candidates.length,
      data: candidates.slice(0, Api.VideoApi.CONSTANT.TRANSCODE_BATCH_LIMIT),
    })
  }, signal)
  api.video.accelerateTranscode = (params, signal) => perform(() => {
    const node = world.byPickcode(params.pickcode)
    world.transcodePushed.add(node.id)
    return success({ msg: '', msg_code: '' })
  }, signal)
  api.video.batchAccelerateTranscode = (params, signal) => perform(() => {
    const parsed = Api.VideoApi.Schema.TranscodeBatchFileIdsSchema.safeParse(params.file_ids)
    if (!parsed.success) {
      throw new Core.Drive115Error(
        `批量转码加速需要 1 至 ${Api.VideoApi.CONSTANT.TRANSCODE_BATCH_LIMIT} 个十进制文件 ID 字符串`,
        Core.Drive115ErrorCode.Unknown,
      )
    }
    parsed.data.forEach((id) => {
      if (world.nodes.has(id))
        world.transcodePushed.add(id)
    })
    return success({ msg: '', msg_code: '' })
  }, signal)
  api.video.getM3u8Url = () => '/mock-assets/demo.m3u8'
  api.video.getM3u8Info = (_url, signal) => perform(() => [], signal)
  api.video.getM3u8 = (pickcode, signal) => perform(() => {
    const node = world.byPickcode(pickcode)
    const hls = node.video?.hls
    if (!hls)
      return []
    return [{ name: `${hls.quality}P`, quality: hls.quality, url: new URL(hls.url, node.url).href }]
  }, signal)
  api.image.getFilesImage = (params, signal) => perform(() => {
    const node = world.byPickcode(params.pickcode)
    return success({ data: { all_url: [node.url], file_name: node.name, file_sha1: node.sha1, origin_url: node.url, pick_code: node.pickcode, source_url: node.url, url: node.url } })
  }, signal)
  api.image.getFilesImglist = params => perform(() => {
    const list = world.list({ ...params, aid: 1, type: 2, cur: 1 })
    return success({ data: list.data, count: list.count })
  })
  api.image.getAndroidFilesImglist = params => perform(() => success(world.list({ ...params, aid: 1, type: 2, cur: 1 })))
  const addTask = (url: string, parentId: string) => {
    world.checkDestination(parentId)
    const id = world.id()
    const node = world.addFile({ parentId, name: `模拟离线文件 ${id}.mp4`, url: '/mock-assets/demo.mp4', size: 18297 })
    const task: Api.OfflineApi.Res.OfflineTask = { info_hash: id.padStart(40, '0'), name: node.name, size: node.size, url, file_id: parentId, add_time: Math.floor(Date.now() / 1000), last_update: Math.floor(Date.now() / 1000), left_time: 0, peers: 0, percentDone: 100, rateDownload: 0, move: 1, status: 2 }
    world.offline.set(task.info_hash, task)
    return task
  }
  api.offline.getOfflineSpace = () => perform(() => success({ sign: 'local-demo', bt_url: '', data: 0, limit: 100, size: '0', time: Math.floor(Date.now() / 1000), url: '' }))
  api.offline.getOfflineGetQuotaPackageInfo = () => perform(() => success({ count: 100, surplus: 100 - world.offline.size, used: world.offline.size, package: [], max_size: 1024 ** 4 }))
  api.offline.getOfflineDownloadPath = () => perform(() => success({ data: [{ file_id: '0', file_name: '全部文件' }] }))
  api.offline.getOfflineTaskLists = (params = {}) => perform(() => {
    const tasks = [...world.offline.values()].filter(task => !params.stat || (params.stat === 11 ? task.status === 2 : params.stat === 9 ? task.status === -1 : task.status === 1))
    const page = params.page ?? 1
    return success({ count: tasks.length, quota: 100, page_count: Math.max(1, Math.ceil(tasks.length / 30)), page, page_row: 30, page_size: 30, total: tasks.length, tasks: tasks.slice((page - 1) * 30, page * 30) })
  })
  api.offline.postOfflineTaskLists = params => api.offline.getOfflineTaskLists(params)
  api.offline.postOfflineAddUrl = params => perform(() => {
    const task = addTask(params.url, params.wp_path_id)
    return success({ info_hash: task.info_hash, name: task.name, url: task.url })
  })
  api.offline.postOfflineAddUrls = params => perform(() => success({ result: values(params, 'url').map((url) => {
    const task = addTask(url, params.wp_path_id)
    return success({ info_hash: task.info_hash, files: [], url })
  }) }))
  api.offline.postOfflineTaskRestart = params => perform(() => {
    const task = world.offline.get(params.info_hash)
    if (!task)
      return Core.normalizeResponse<Api.OfflineApi.Res.OfflineTaskRestart>({ state: false, error_msg: '任务已不存在，请刷新列表' })
    Object.assign(task, { status: 1, move: 0, percentDone: 0, rateDownload: 1024, last_update: Math.floor(Date.now() / 1000) })
    delete task.display_status
    delete task.status_text
    delete task.display_percent
    return Core.normalizeResponse<Api.OfflineApi.Res.OfflineTaskRestart>({ state: true })
  })
  api.offline.postOfflineTaskDel = params => perform(() => {
    ids(params, 'hash').forEach(hash => world.offline.delete(hash))
    return Core.normalizeResponse<Api.OfflineApi.Res.OfflineTaskDel>({ state: true })
  })
  api.offline.postOfflineTaskClear = params => perform(() => {
    world.offline.forEach((task, hash) => {
      if (params.flag === 0 || (params.flag === 1 && task.status === 2) || (params.flag === 2 && task.status === -1))
        world.offline.delete(hash)
    })
    return Core.normalizeResponse<Api.OfflineApi.Res.OfflineTaskClear>({ state: true })
  })
  api.offline.getOfflineTorrent = params => perform(() => success({ state: true, info_hash: params.sha1, torrent_name: '本地模拟种子', file_size: 18297, file_count: 1, torrent_filelist_web: [{ path: '模拟视频.mp4', size: 18297, wanted: 1 }] } satisfies Api.OfflineApi.Res.OfflineTorrent))
  api.offline.postOfflineAddTaskBt = params => perform(() => {
    const task = addTask(`magnet:?xt=urn:btih:${params.info_hash}`, params.wp_path_id ?? '0')
    return success({ info_hash: task.info_hash })
  })
  api.upload.account = (_userid, signal) => perform(() => ({ userkey: 'local-demo-no-credentials' }), signal)
  api.upload.registered = (session, signal) => perform(() => [...world.nodes.values()].find((node): node is Extract<MockNode, {
    kind: 'file'
  }> => node.kind === 'file' && node.pickcode === session.pickcode)?.pickcode ?? false, signal)
  api.upload.upload = async (params, signal) => {
    signal?.throwIfAborted()
    if (!(params.file instanceof Blob))
      throw new TypeError('本地演示上传仅接受文件')
    const file = new File([params.file], params.filename)
    return perform(() => {
      const parentId = params.target.replace(/^U_\d+_/, '')
      const node = world.addUploadedFile({ parentId, file })
      return success({ data: { aid: 1, area_id: 1, cid: parentId, file_name: node.name, file_ptime: Math.floor(Date.now() / 1000), file_status: 1, file_id: node.id, file_size: String(node.size), pick_code: node.pickcode, sha1: world.byPickcode(node.pickcode).sha1, sp: 0, file_type: 1, object_id: node.id, user_id: params.userid, is_video: 0 } })
    }, signal)
  }
  return api
}
