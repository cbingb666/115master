import type { Router } from 'vue-router'
import type { LibraryFilm, LibraryVersion } from '../model'
import { describe, expect, it, vi } from 'vitest'
import { playLibraryFilm, playLibraryVersion } from '../playback'

function makeVersion(overrides: Partial<LibraryVersion> = {}): LibraryVersion {
  return {
    fileUid: 'uid-1',
    fid: '1',
    sourceId: '115:1',
    fileName: '星际远航.2024.mkv',
    extension: 'mkv',
    formatLabel: 'MKV',
    sizeBytes: 1000,
    parentNativeId: '10',
    pickCode: 'pick-main',
    durationSec: 6000,
    qualityTags: [],
    presence: 'present',
    ...overrides,
  }
}

function makeFilm(overrides: Partial<LibraryFilm> = {}): LibraryFilm {
  const version = overrides.versions?.[0] ?? makeVersion()
  return {
    mediaKey: 'douban:1',
    title: '星际远航',
    aliases: [],
    mediaType: 'movie',
    categoryLabel: '电影',
    genres: ['科幻'],
    recordTags: [],
    directors: [],
    actors: [],
    versions: [version],
    defaultVersion: version,
    labelIds: [],
    addedAtMs: 1,
    ...overrides,
  }
}

function makeRouter() {
  const push = vi.fn(async () => {})
  return { router: { push } as unknown as Router, push }
}

describe('library playback routing', () => {
  it('hands progress playback to the existing player with a start time query', () => {
    const version = makeVersion({ fileUid: 'uid-1', pickCode: 'pick-a' })
    const film = makeFilm({
      versions: [version],
      defaultVersion: version,
      progress: {
        percent: 42,
        seconds: 2520,
        duration: 6000,
        recent: {} as never,
        version,
      },
    })
    const { router, push } = makeRouter()
    playLibraryFilm(router, film, true)
    expect(push).toHaveBeenCalledWith({
      name: 'video',
      state: { libraryPlayback: true },
      params: { pickCode: 'pick-a' },
      query: { t: '2520' },
    })
  })

  it('plays from the beginning when progress is disabled or absent', () => {
    const film = makeFilm()
    const { router, push } = makeRouter()
    playLibraryFilm(router, film, false)
    expect(push).toHaveBeenCalledWith({ name: 'video', state: { libraryPlayback: true }, params: { pickCode: 'pick-main' } })
  })

  it('plays a selected version directly and ignores versions without a pickCode', () => {
    const primary = makeVersion({ fileUid: 'uid-1', pickCode: 'pick-a' })
    const other = makeVersion({ fileUid: 'uid-2', pickCode: 'pick-b', fileName: '另一个版本.mkv' })
    const film = makeFilm({
      versions: [primary, other],
      progress: { percent: 20, seconds: 600, duration: 3000, recent: {} as never, version: primary },
    })
    const { router, push } = makeRouter()
    playLibraryVersion(router, film, other, true)
    expect(push).toHaveBeenCalledWith({ name: 'video', state: { libraryPlayback: true }, params: { pickCode: 'pick-b' } })

    push.mockClear()
    playLibraryVersion(router, film, makeVersion({ fileUid: 'uid-empty', pickCode: undefined }), true)
    expect(push).not.toHaveBeenCalled()

    playLibraryVersion(router, film, makeVersion({ fileUid: 'uid-missing', pickCode: 'pick-x', presence: 'missing' }), true)
    expect(push).not.toHaveBeenCalled()

    push.mockClear()
    playLibraryFilm(router, makeFilm({ versions: [], defaultVersion: undefined }), true)
    expect(push).not.toHaveBeenCalled()
  })

  it('falls back to a playable version without resuming a missing progress version', () => {
    const missing = makeVersion({ fileUid: 'uid-missing', pickCode: 'pick-old', presence: 'missing' })
    const primary = makeVersion({ fileUid: 'uid-1', pickCode: 'pick-a' })
    const film = makeFilm({
      versions: [missing, primary],
      defaultVersion: primary,
      progress: { percent: 50, seconds: 1800, duration: 3600, recent: {} as never, version: missing },
    })
    const { router, push } = makeRouter()
    playLibraryFilm(router, film, true)
    expect(push).toHaveBeenCalledWith({ name: 'video', state: { libraryPlayback: true }, params: { pickCode: 'pick-a' } })
  })

  it('prefers the progress version over the default version', () => {
    const primary = makeVersion({ fileUid: 'uid-1', pickCode: 'pick-a' })
    const other = makeVersion({ fileUid: 'uid-2', pickCode: 'pick-b' })
    const film = makeFilm({
      versions: [primary, other],
      defaultVersion: primary,
      progress: {
        percent: 30,
        seconds: 900.7,
        duration: 3000,
        recent: {} as never,
        version: other,
      },
    })
    const { router, push } = makeRouter()
    playLibraryFilm(router, film, true)
    expect(push).toHaveBeenCalledWith({
      name: 'video',
      state: { libraryPlayback: true },
      params: { pickCode: 'pick-b' },
      query: { t: '900' },
    })
  })
})
