import type { Share } from '@115master/drive115'
import type { DemandHandle, DemandItem, DemandResult, ReadItem } from '@115master/media-index'
import type { NfoMovie } from '@115master/movie-source'
import type { MediaIndexRuntime } from './runtime'
import { movieToNfoMovie } from '@115master/media-index'
import { getFilesItemId, getFilesItemParent } from '@/utils/filesItem'
import { mapFilesItemToEntry } from './runtime'

export interface GalleryIndexRowProjection {
  fid: string
  status: ReadItem['status']
  movie?: NfoMovie
  source?: string
  posterRef?: string
  stillRefs: string[]
  stale: boolean
  changeSeq: number
  fileRev: number | null
  detail?: string
}

export function projectReadItemForGallery(item: ReadItem, changeSeq: number): GalleryIndexRowProjection {
  const providers = [...new Set(item.provenance.map(p => p.sourceKey.split(':')[0]).filter(Boolean))]
  const poster = item.art.find(a => a.kind === 'poster')
  const stills = item.art.filter(a => a.kind === 'still' || a.kind === 'fanart').map(a => a.ref)

  return {
    fid: item.fid,
    status: item.status,
    movie: item.movie ? movieToNfoMovie(item.movie) : undefined,
    source: providers.length ? providers.join(' · ') : undefined,
    posterRef: poster?.ref,
    stillRefs: stills,
    stale: item.stale,
    changeSeq,
    fileRev: item.fileRev,
    detail: item.reason ?? undefined,
  }
}

/**
 * 长廊通用需求桥接器：
 * - 先注册 onResult 再提交 replace，单文件提交即触发 onUpdate 局部刷新卡片
 * - 严格复用宿主当前可见区（visible -> P0）与既有预读窗口（ahead -> P1）
 * - 切目录 / 换号 / 停用 / 卸载时立即释放旧句柄与行上下文，拒绝陈旧回调
 */
export function createGalleryDemandBridge(options: {
  runtime: MediaIndexRuntime
  onUpdate: (fid: string, projection: GalleryIndexRowProjection | undefined) => void
}) {
  const { runtime, onUpdate } = options
  let handle: DemandHandle | null = null
  let unsubResult: (() => void) | null = null
  let viewRev = 0
  let revision = 0
  let lastScopeKey = ''
  /** fid -> contextId */
  let activeContexts = new Map<string, string>()
  let lastSnapshotKey = ''
  const lastAcceptedChangeSeq = new Map<string, number>()

  function ensureHandle(): DemandHandle | null {
    if (handle)
      return handle
    handle = runtime.openDemand()
    if (!handle)
      return null

    // 严格遵守 05 §2.2：先挂 onResult，再发 replace
    unsubResult = handle.onResult((result: DemandResult) => {
      if (!handle || result.sessionId !== handle.sessionId)
        return
      if (result.viewRev !== viewRev)
        return
      const expectedContext = activeContexts.get(result.item.fid)
      if (!expectedContext || expectedContext !== result.contextId)
        return
      const prevSeq = lastAcceptedChangeSeq.get(result.item.fid) ?? -1
      if (result.changeSeq < prevSeq)
        return
      lastAcceptedChangeSeq.set(result.item.fid, result.changeSeq)
      onUpdate(result.item.fid, projectReadItemForGallery(result.item, result.changeSeq))
    })
    return handle
  }

  function clearContexts() {
    runtime.releaseRowContexts(activeContexts.values())
    activeContexts.clear()
  }

  function syncViewport(params: {
    scopeKey: string
    paused: boolean
    fast: boolean
    isRecentArea: boolean
    inActiveFilterScope: boolean
    visible: readonly Share.Entity.FilesItem[]
    ahead: readonly Share.Entity.FilesItem[]
  }) {
    if (!runtime.enabled.value) {
      dispose()
      return
    }

    const activeHandle = ensureHandle()
    if (!activeHandle)
      return

    if (params.scopeKey !== lastScopeKey) {
      lastScopeKey = params.scopeKey
      viewRev++
      lastSnapshotKey = ''
      lastAcceptedChangeSeq.clear()
      clearContexts()
    }

    if (params.paused) {
      if (lastSnapshotKey !== 'paused') {
        lastSnapshotKey = 'paused'
        revision++
        void activeHandle.replace({
          sessionId: activeHandle.sessionId,
          viewRev,
          revision,
          fast: false,
          items: [],
        })
      }
      return
    }

    const sourceKind = params.isRecentArea ? 'history' : 'primaryRow'
    const items: DemandItem[] = []
    const nextContexts = new Map<string, string>()
    const seen = new Set<string>()

    const pushGroup = (files: readonly Share.Entity.FilesItem[], urgency: 'visible' | 'prefetch') => {
      let rank = 0
      for (const file of files) {
        if (file.fc !== 1 || file.iv !== 1)
          continue
        const fid = getFilesItemId(file)
        if (!fid || seen.has(fid))
          continue
        seen.add(fid)

        const prevCtx = activeContexts.get(fid)
        const contextId = prevCtx ?? runtime.registerRowContext(file, sourceKind, params.inActiveFilterScope)
        if (!contextId)
          continue
        nextContexts.set(fid, contextId)

        items.push({
          fid,
          contextId,
          urgency,
          rank: rank++,
          parentId: getFilesItemParent(file) || null,
          entry: sourceKind === 'primaryRow' ? mapFilesItemToEntry(file) : null,
        })
      }
    }

    // 真实可见 P0 优先于预读窗口 P1
    pushGroup(params.visible, 'visible')
    pushGroup(params.ahead, 'prefetch')

    // 释放本帧不再关注的旧行上下文
    for (const [fid, ctxId] of activeContexts) {
      if (!nextContexts.has(fid))
        runtime.releaseRowContexts([ctxId])
    }
    activeContexts = nextContexts

    const snapKey = JSON.stringify([
      viewRev,
      params.fast,
      items.map(i => [i.fid, i.urgency, i.rank, i.parentId, i.entry?.name, i.entry?.updatedRaw]),
    ])
    if (snapKey === lastSnapshotKey)
      return
    lastSnapshotKey = snapKey
    revision++

    void activeHandle.replace({
      sessionId: activeHandle.sessionId,
      viewRev,
      revision,
      fast: params.fast,
      items,
    })
  }

  function dispose() {
    unsubResult?.()
    unsubResult = null
    if (handle) {
      void handle.dispose()
      handle = null
    }
    clearContexts()
    lastAcceptedChangeSeq.clear()
    lastSnapshotKey = ''
  }

  return {
    syncViewport,
    dispose,
  }
}
