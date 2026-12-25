// @vitest-environment jsdom
import type { PropType } from 'vue'
import type { LibraryFilm, LibraryVersion } from '../model'
import { describe, expect, it, vi } from 'vitest'
import { createApp, defineComponent, h, nextTick, shallowRef } from 'vue'
import { FilmLandscapeCard, FilmPosterCard } from '../components/FilmCard'

function makeVersion(): LibraryVersion {
  return {
    fileUid: 'uid-a',
    fid: '100',
    sourceId: '115:1',
    fileName: '星际远航.mkv',
    extension: 'mkv',
    formatLabel: 'MKV',
    sizeBytes: 2_000_000_000,
    parentNativeId: '10',
    pickCode: 'pick-a',
    durationSec: 7200,
    qualityTags: ['4K'],
    presence: 'present',
  }
}

function makeFilm(): LibraryFilm {
  const version = makeVersion()
  return {
    mediaKey: 'douban:1',
    title: '星际远航',
    aliases: [],
    year: 2024,
    mediaType: 'movie',
    categoryLabel: '电影',
    rating: 8.6,
    genres: ['科幻'],
    recordTags: [],
    posterUrl: 'https://example.invalid/poster.jpg',
    backdropUrl: 'https://example.invalid/backdrop.jpg',
    directors: [],
    actors: [],
    versions: [version],
    defaultVersion: version,
    progress: {
      percent: 42,
      seconds: 2520,
      duration: 7200,
      recent: {} as never,
      version,
    },
    labelIds: [],
    addedAtMs: 1,
    durationSec: 7200,
  }
}

const Parent = defineComponent({
  props: {
    film: { type: Object as PropType<LibraryFilm>, required: true },
    tick: { type: Number, default: 0 },
  },
  setup(props) {
    const onOpen = vi.fn()
    const onPlay = vi.fn()
    return () => h('div', { 'data-tick': props.tick }, [
      h(FilmPosterCard, { film: props.film, onOpen, onPlay }),
      h(FilmLandscapeCard, { film: props.film, onOpen, onPlay }),
    ])
  },
})

describe('film card memoization', () => {
  it('keeps cached card output while props stay stable and updates when the film changes', async () => {
    let titleReads = 0
    const base = makeFilm()
    const track = (target: LibraryFilm): LibraryFilm => new Proxy(target, {
      get(object, property, receiver) {
        if (property === 'title')
          titleReads += 1
        return Reflect.get(object, property, receiver)
      },
    })
    const film = track(base)
    const filmRef = shallowRef<LibraryFilm>(film)
    const tick = shallowRef(0)
    const root = document.createElement('div')
    document.body.append(root)
    const app = createApp({
      setup: () => () => h(Parent, { film: filmRef.value, tick: tick.value }),
    })
    app.mount(root)
    await nextTick()
    expect(root.querySelectorAll('.lib-pcard')).toHaveLength(1)
    expect(root.querySelectorAll('.lib-cwcard')).toHaveLength(1)
    const readsAfterMount = titleReads
    expect(readsAfterMount).toBeGreaterThan(0)
    const posterNode = root.querySelector('.lib-pcard')

    tick.value += 1
    await nextTick()
    expect(root.querySelector('.lib-pcard')).toBe(posterNode)
    expect(titleReads).toBe(readsAfterMount)

    const nextBase = { ...base, title: '星际远航 2', progress: undefined }
    titleReads = 0
    filmRef.value = track(nextBase)
    await nextTick()
    expect(root.querySelector('.lib-pcard__title')?.textContent).toBe('星际远航 2')
    expect(root.querySelector('.lib-cwcard__title')?.textContent).toBe('星际远航 2')
    expect(titleReads).toBeGreaterThan(0)
    app.unmount()
    root.remove()
  })
})
