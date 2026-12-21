// @vitest-environment jsdom

import type { Share } from '@115master/drive115'
import type { GalleryIndexRowProjection } from '../galleryBridge'
import { createMemoryMediaIndexStore } from '@115master/media-index'
import { describe, expect, it } from 'vitest'
import { createGalleryDemandBridge } from '../galleryBridge'
import { createMediaIndexRuntime } from '../runtime'

function makeFileItem(fid: string, cid: string, name: string, fc: 0 | 1 = 1, iv = 1): Share.Entity.FilesItem {
  if (fc === 0) {
    return { fc: 0, cid, pid: '0', n: name, t: '1', tu: '1', ns: name, fdesc: '', m: 0, is_mark: 0, fl: [] } as unknown as Share.Entity.FilesItem
  }
  return {
    fc: 1,
    fid,
    cid,
    pid: cid,
    n: name,
    ns: name,
    s: 1024,
    sha: 'a'.repeat(40),
    t: '1700000000',
    tu: '1700000100',
    play_long: 3600,
    iv,
    pc: `pc-${fid}`,
    ico: 'mp4',
  } as unknown as Share.Entity.FilesItem
}

describe('gallery 通用需求桥接器', () => {
  it('按可见 P0 和预读 P1 提交需求、过滤目录，且后台暂停时仍单文件即时交付并拒绝切目录后的陈旧结果', async () => {
    const store = createMemoryMediaIndexStore()
    const runtime = createMediaIndexRuntime({
      store,
      broadcast: null,
      autoPump: false,
      drive: {
        listFiles: async q => ({
          state: true,
          code: 0,
          count: 0,
          offset: q.offset,
          limit: q.limit,
          order: 'file_name',
          is_asc: 1,
          fc_mix: 1,
          data: [],
        }),
        getFileInfo: async () => ({ state: true, code: 0, data: {} }),
        readNfoBytes: async () => ({ bytes: new Uint8Array() }),
      },
      sources: {
        lookup: async req => ({
          result: 'hit',
          externalId: req.query.code ?? null,
          movie: {
            title: `即时标题 ${req.query.code}`,
            originalTitle: null,
            code: req.query.code ?? null,
            year: 2025,
            premiered: '2025-01-01',
            runtimeMin: 90,
            plot: '简介',
            actors: [],
            directors: [],
            studios: [],
            genres: [],
            tags: [],
            series: null,
            showTitle: null,
            season: null,
            episode: null,
            ratings: [],
            ids: [],
          },
          art: [],
        }),
      },
    })

    await runtime.bindAccount('100000001')
    await runtime.enableWithConsent({
      localNfo: false,
      localImage: false,
      onlineSources: [{ provider: 'JavDB', batch: true, persist: true, image: true, order: 2 }],
    })
    await runtime.pause()

    const updates = new Map<string, GalleryIndexRowProjection>()
    const bridge = createGalleryDemandBridge({
      runtime,
      onUpdate(fid, projection) {
        if (projection)
          updates.set(fid, projection)
        else
          updates.delete(fid)
      },
    })

    bridge.syncViewport({
      scopeKey: 'dir-42',
      paused: false,
      fast: false,
      isRecentArea: false,
      inActiveFilterScope: true,
      visible: [
        makeFileItem('0', '999', '子目录', 0, 0),
        makeFileItem('810', '42', 'GAL-810.mp4', 1, 1),
      ],
      ahead: [
        makeFileItem('811', '42', 'GAL-811.mp4', 1, 1),
      ],
    })

    await runtime.service.value!.drain(40)

    expect(updates.get('810')?.movie?.title).toBe('即时标题 GAL-810')
    expect(updates.get('811')?.movie?.title).toBe('即时标题 GAL-811')
    expect(updates.has('999')).toBe(false)

    bridge.dispose()
    runtime.dispose()
  })
})
