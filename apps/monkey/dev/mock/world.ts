import type { Api, Share } from '@115master/drive115'
import { isImageExtension } from '../../src/utils/imageType'
import { actorAliasDemo } from './actorAliases'
import { getMockFileType } from './fileTypes'
import fixtures from './fixtures.json'

export type MockScenario = 'default' | 'empty' | 'slow' | 'error' | 'expired'

interface NodeBase {
  id: string
  parentId: string
  name: string
  created: number
  modified: number
  labels: string[]
  starred: boolean
  starredAt?: number
  top: boolean
  score: number
  deleted: number | null
  historyOnly?: boolean
}

interface MockVideoMetadata {
  width: number
  height: number
  duration: number
  hls?: { url: string, quality: number }
}

export type MockNode = NodeBase & (
  | { kind: 'folder' }
  | { kind: 'file', size: number, pickcode: string, url: string, sha1: string, video?: MockVideoMetadata }
)

export const defaultMockVideoMetadata: Readonly<MockVideoMetadata> = { width: 160, height: 90, duration: 3 }

type Query = Api.FileApi.Req.GetFiles & Partial<Api.FileApi.Req.GetFilesSearch>
const created = 1794873600

function compareNodes(a: MockNode, b: MockNode, order: NonNullable<Api.FileApi.Res.Files['order']>): number {
  switch (order) {
    case 'star_time':
      return (a.starredAt ?? a.created) - (b.starredAt ?? b.created)
    case 'file_name':
      return a.name.localeCompare(b.name, 'zh-CN', { numeric: true })
    case 'file_size':
      return (a.kind === 'file' ? a.size : 0) - (b.kind === 'file' ? b.size : 0)
    case 'user_ptime':
      return a.created - b.created
    case 'user_utime':
      return a.modified - b.modified
    default:
      return 0
  }
}

export function parseScenario(search: string): MockScenario {
  const value = new URLSearchParams(search).get('scenario')
  return value === 'empty' || value === 'slow' || value === 'error' || value === 'expired' ? value : 'default'
}

export class MockWorld {
  readonly nodes = new Map<string, MockNode>()
  readonly tags = new Map<string, Share.Entity.TagItem>()
  readonly offline = new Map<string, Api.OfflineApi.Res.OfflineTask>()
  readonly history = new Map<string, number>()
  readonly shortcuts = new Map<string, number>()
  readonly transcodePushed = new Set<string>()
  authenticated: boolean
  private nextId = 1000

  constructor(readonly scenario: MockScenario) {
    this.authenticated = scenario !== 'expired'
    if (scenario === 'empty')
      return
    this.tags.set('1', { id: '1', name: '演示素材', color: '#2670FC', create_time: created, update_time: created, sort: '1' })
    this.tags.set('2', { id: '2', name: '待整理', color: '#F78C26', create_time: created, update_time: created, sort: '2' })
    this.addFolder('0', '视频与字幕', '100')
    this.addFolder('0', '图片', '101')
    this.addFolder('0', '分页示例', '102')
    this.addFolder('100', '多格式样例', '103')
    this.addFolder('0', '音频', '104')
    this.addFolder('0', '文档与其他', '105')
    this.addFolder('0', '压缩包', '106')
    this.addFile({ id: '200', parentId: '100', name: '本地演示.mp4', pickcode: 'mock-video', url: '/mock-assets/demo.mp4', size: 18297 })
    const numberedCode = typeof location !== 'undefined' && new URLSearchParams(location.search).get('libreDmm') === 'public'
      ? 'YJNS-002'
      : 'DEMO-001'
    this.addFile({ id: '204', parentId: '100', name: `${numberedCode} 影片信息演示.mp4`, pickcode: 'mock-movie-video', url: '/mock-assets/demo.mp4', size: 18297 })
    if (actorAliasDemo()) {
      for (let index = 2; index <= 6; index++) {
        this.addFile({
          id: String(280 + index),
          parentId: '100',
          name: `DEMO-00${index}.mp4`,
          pickcode: `mock-actor-alias-${index}`,
          url: '/mock-assets/demo.mp4',
          size: 18297,
        })
      }
    }
    this.addFile({
      id: '205',
      parentId: '100',
      name: '液态频谱.mp4',
      pickcode: 'mock-liquid-spectrum',
      url: '/mock-assets/liquid-spectrum-4k-hevc.mp4',
      size: 9304527,
      video: {
        width: 3840,
        height: 2160,
        duration: 8,
        hls: { url: 'liquid-spectrum-360p.m3u8', quality: 360 },
      },
    })
    this.addFile({ id: '201', parentId: '100', name: '本地演示.srt', pickcode: 'mock-subtitle', url: '/mock-assets/demo.srt', size: 250 })
    this.addFile({ id: '202', parentId: '101', name: '演示图片.svg', pickcode: 'mock-image', url: '/mock-assets/demo.svg', size: 2048 })
    this.addFile({ id: '203', parentId: '0', name: '欢迎使用本地演示.txt', pickcode: 'mock-readme', url: '/mock-assets/readme.txt', size: 400 })
    this.addFile({ id: '206', parentId: '103', name: '潮汐来信.nfo', url: '/mock-assets/tide.nfo', size: 1075 })
    this.addFile({ id: '207', parentId: '103', name: '潮汐来信-poster.svg', url: '/mock-assets/tide-poster.svg', size: 1662 })
    this.addFile({ id: '208', parentId: '103', name: '潮汐来信-fanart.svg', url: '/mock-assets/tide-fanart.svg', size: 1222 })
    this.addFile({ id: '209', parentId: '103', name: '发行说明.NFO', url: '/mock-assets/readme.txt', size: 291 })
    this.addFile({ id: '250', parentId: '103', name: '潮汐来信.mp4', pickcode: 'mock-tide', url: '/mock-assets/demo.mp4', size: 18297 })
    this.addFolder('103', '示例影片', '107')
    this.addFile({ id: '260', parentId: '107', name: '星际远航.mkv', pickcode: 'mock-interstellar', url: '/mock-assets/demo.mkv', size: 2147483648 })
    this.addFile({ id: '261', parentId: '107', name: '环星纪.mp4', pickcode: 'mock-orbital', url: '/mock-assets/demo.mp4', size: 1610612736 })
    this.addFile({ id: '264', parentId: '107', name: '家庭录像 2024.mp4', pickcode: 'mock-home-video', url: '/mock-assets/demo.mp4', size: 335544320 })
    this.addFile({ id: '265', parentId: '107', name: '雪夜列车.mkv', pickcode: 'mock-snow-train', url: '/mock-assets/demo.mkv', size: 2952790016 })
    fixtures.forEach(file => this.addFile(file))
    this.get('200').labels = ['1']
    this.get('200').starred = true
    this.get('202').labels = ['1', '2']
    this.get('205').labels = ['2']
    this.get('250').labels = ['1']
    this.get('210').labels = ['1', '2']
    this.get('211').labels = ['1', '2']
    this.get('212').labels = ['1', '2']
    this.get('260').labels = ['1']
    this.get('261').labels = ['1']
    this.get('264').labels = ['2']
    this.get('265').labels = ['2']
    this.shortcuts.set('100', 0)
    for (let index = 1; index <= 125; index++)
      this.addFile({ id: String(300 + index), parentId: '102', name: `示例文档 ${String(index).padStart(3, '0')}.txt`, pickcode: `mock-document-${index}`, url: '/mock-assets/readme.txt', size: index * 512 })
    this.addFile({ id: '900', parentId: '0', name: '已删除的演示文件.txt', pickcode: 'mock-deleted', url: '/mock-assets/readme.txt', size: 128 })
    this.get('900').deleted = created
    this.nodes.forEach((node) => {
      node.created = created
      node.modified = created
    })
    for (const [index, status] of [1, 2, -1].entries()) {
      const infoHash = String(800 + index).padStart(40, '0')
      const name = status === 1 ? '下载中的演示任务.mp4' : status === 2 ? '本地演示.mp4' : '失败的演示任务.mp4'
      this.offline.set(infoHash, {
        info_hash: infoHash,
        name,
        size: 18297,
        url: `magnet:?xt=urn:btih:${infoHash}`,
        file_id: '100',
        add_time: created,
        last_update: created,
        left_time: status === 1 ? 20 : 0,
        peers: status === 1 ? 3 : 0,
        percentDone: status === 2 ? 100 : status === 1 ? 45 : 0,
        rateDownload: status === 1 ? 1024 : 0,
        move: 1,
        status,
      })
    }
  }

  id() { return String(this.nextId++) }

  get(id: string): MockNode {
    const node = this.nodes.get(id)
    if (!node)
      throw new Error(`本地文件不存在: ${id}`)
    return node
  }

  byPickcode(pickcode: string) {
    const node = [...this.nodes.values()].find(node => node.kind === 'file' && node.pickcode === pickcode && !this.isDeleted(node))
    if (!node || node.kind !== 'file')
      throw new Error(`本地文件不存在: ${pickcode}`)
    return node
  }

  addFolder(parentId: string, name: string, id = this.id()) {
    this.checkDestination(parentId)
    this.nodes.set(id, { ...this.base(id, parentId, name), kind: 'folder' })
    return id
  }

  addFile(input: {
    id?: string
    parentId: string
    name: string
    pickcode?: string
    url: string
    size: number
    sha1?: string
    video?: MockVideoMetadata
  }) {
    this.checkDestination(input.parentId)
    const id = input.id ?? this.id()
    const node: MockNode = {
      ...this.base(id, input.parentId, input.name),
      kind: 'file',
      size: input.size,
      pickcode: input.pickcode ?? `mock-file-${id}`,
      url: new URL(input.url, typeof location === 'undefined' ? 'http://localhost' : location.href).href,
      sha1: input.sha1 ?? id.padStart(40, '0'),
      video: input.video,
    }
    this.nodes.set(id, node)
    return node
  }

  addUploadedFile({ parentId, file, sha1 }: { parentId: string, file: File, sha1?: string }) {
    const node = this.addFile({ parentId, name: file.name, size: file.size, url: URL.createObjectURL(file), sha1 })
    return { id: node.id, pickcode: node.pickcode, name: node.name, size: node.size }
  }

  checkDestination(id: string) {
    if (id === '0')
      return
    const node = this.get(id)
    if (node.kind !== 'folder' || this.isDeleted(node))
      throw new Error('目标目录不存在')
  }

  isWithin(node: MockNode, parentId: string): boolean {
    let current = node.parentId
    const seen = new Set<string>()
    while (current !== '0' && !seen.has(current)) {
      if (current === parentId)
        return true
      seen.add(current)
      current = this.nodes.get(current)?.parentId ?? '0'
    }
    return parentId === '0'
  }

  isDeleted(node: MockNode): boolean {
    if (node.deleted !== null)
      return true
    let current = this.nodes.get(node.parentId)
    while (current) {
      if (current.deleted !== null)
        return true
      current = this.nodes.get(current.parentId)
    }
    return false
  }

  rename(id: string, name: string) {
    const node = this.get(id)
    if (node.name !== name) {
      node.name = name
      node.modified = Math.floor(Date.now() / 1000)
    }
  }

  move(ids: string[], parentId: string) {
    this.checkDestination(parentId)
    const target = this.nodes.get(parentId)
    const nodes = ids.map(id => this.get(id))
    if (nodes.some(node => node.id === parentId || (target && this.isWithin(target, node.id))))
      throw new Error('不能将目录移入自身或子目录')
    nodes.forEach((node) => {
      if (node.parentId !== parentId) {
        node.parentId = parentId
        node.modified = Math.floor(Date.now() / 1000)
      }
    })
  }

  restore(ids: string[]) {
    ids.forEach((id) => {
      const node = this.get(id)
      node.deleted = null
      const parent = this.nodes.get(node.parentId)
      if (node.parentId !== '0' && (!parent || this.isDeleted(parent))) {
        node.parentId = '0'
        node.modified = Math.floor(Date.now() / 1000)
      }
    })
  }

  remove(ids: string[]) {
    const removed = [...this.nodes.values()].filter(node => ids.includes(node.id) || ids.some(id => this.isWithin(node, id)))
    removed.forEach(node => this.nodes.delete(node.id))
  }

  path(id: string): Share.Entity.PathItem[] {
    const result: Share.Entity.PathItem[] = []
    let node = this.nodes.get(id)
    while (node) {
      result.unshift({ cid: node.id, name: node.name, aid: '1', pid: node.parentId, p_cid: node.parentId, isp: '0', iss: '0', fv: '0', fvs: '0' })
      node = this.nodes.get(node.parentId)
    }
    result.unshift({ cid: '0', name: '全部文件', aid: '1', pid: '0', p_cid: '0', isp: '0', iss: '0', fv: '0', fvs: '0' })
    return result
  }

  item(node: MockNode): Share.Entity.FilesItem {
    const extension = node.kind === 'file' ? node.name.split('.').pop()?.toLowerCase() ?? '' : 'folder'
    const isVideo = node.kind === 'file' && getMockFileType(extension) === 4
    const base = {
      n: node.name,
      ns: node.name,
      m: node.starred ? 1 : 0,
      ...(node.starred && { star_time: node.starredAt ?? node.created }),
      pc: node.kind === 'file' ? node.pickcode : '',
      s: node.kind === 'file' ? node.size : 0,
      t: node.created,
      tu: node.modified,
      play_long: isVideo ? (node.video ?? defaultMockVideoMetadata).duration : 0,
      current_time: node.kind === 'file' ? this.history.get(node.pickcode) ?? 0 : 0,
      sha: node.kind === 'file' ? node.sha1 : '',
      iv: isVideo ? 1 : 0,
      vdi: isVideo ? (node.video?.hls ? 5 : 0) : undefined,
      ico: extension,
      pid: node.parentId,
      is_top: Number(node.top),
      score: node.score,
      fl: node.labels.flatMap(id => this.tags.get(id) ?? []),
      u: node.kind === 'file' && isImageExtension(extension) ? node.url : '',
    } satisfies Omit<Share.Entity.FileItemBase, 'fc'>
    return node.kind === 'file' ? { ...base, fc: 1, fid: node.id, cid: node.parentId } : { ...base, fc: 0, cid: node.id, issct: this.shortcuts.has(node.id) ? 1 : 0 }
  }

  list(params: Query, search = false): Api.FileApi.Res.Files {
    const cid = params.cid ?? '0'
    const recursive = search || (Boolean(params.star) && !params.cur) || (Boolean(params.type) && !params.cur)
    const labels = params.file_label?.split(',').filter(Boolean) ?? []
    let nodes = [...this.nodes.values()].filter(node => !this.isDeleted(node) && (recursive ? this.isWithin(node, cid) : node.parentId === cid))
    nodes = nodes.filter((node) => {
      if (params.type === 4 && !params.cur && params.show_dir === 0 && node.kind === 'file' && node.historyOnly)
        return false
      const item = this.item(node)
      if (params.star && !node.starred)
        return false
      if ((params.show_dir === 0 || params.fc === 2) && node.kind === 'folder')
        return false
      if ((params.fc === 1 || params.nf === '1') && node.kind !== 'folder')
        return false
      if (params.search_value && !node.name.toLocaleLowerCase().includes(params.search_value.toLocaleLowerCase()))
        return false
      if (params.suffix && !params.suffix.split(',').includes(item.ico))
        return false
      if (params.date && !new Date(node.created * 1000).toISOString().startsWith(params.date))
        return false
      if (!labels.every(id => node.labels.includes(id)))
        return false
      const type = getMockFileType(item.ico)
      return !params.type || (node.kind === 'file' && type === params.type)
    })
    const order = params.o ?? (params.star && !params.cur && !search ? 'star_time' : 'file_name')
    const asc = Number(params.asc ?? (order === 'star_time' ? 0 : 1)) === 0 ? 0 : 1
    nodes.sort((a, b) => {
      if (a.top !== b.top)
        return Number(b.top) - Number(a.top)
      if (order !== 'star_time' && !Number(params.fc_mix) && a.kind !== b.kind)
        return a.kind === 'folder' ? -1 : 1
      const compare = compareNodes(a, b, order)
      return asc ? compare : -compare
    })
    return { state: true, count: nodes.length, file_count: nodes.filter(node => node.kind === 'file').length, folder_count: nodes.filter(node => node.kind === 'folder').length, order, is_asc: asc, fc_mix: params.fc_mix ?? 0, offset: params.offset, cur: Math.floor(params.offset / params.limit) + 1, path: this.path(cid), data: nodes.slice(params.offset, params.offset + params.limit).map(node => this.item(node)) }
  }

  subtitles(pickcode: string): Share.Entity.MoviesSubtitleItem[] {
    const video = this.byPickcode(pickcode)
    return [...this.nodes.values()].flatMap((node) => {
      if (node.kind !== 'file' || node.parentId !== video.parentId || this.isDeleted(node))
        return []
      const type = node.name.split('.').pop()?.toLowerCase()
      if (type !== 'srt' && type !== 'ass' && type !== 'vtt')
        return []
      return [{ language: '', sid: node.pickcode, title: node.name, type, url: node.url, caption_map_id: '0', file_id: node.id, file_name: node.name, is_caption_map: false, pick_code: node.pickcode, sha1: node.sha1, sync_time: 0 }]
    })
  }

  private base(id: string, parentId: string, name: string): NodeBase {
    const now = Math.floor(Date.now() / 1000)
    return { id, parentId, name, created: now, modified: now, labels: [], starred: false, top: false, score: 0, deleted: null }
  }
}

export function createMockWorld(scenario: MockScenario = 'default') {
  return new MockWorld(scenario)
}
