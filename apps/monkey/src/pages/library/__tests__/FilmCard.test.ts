// @vitest-environment jsdom
import type { PropType } from 'vue'
import type { LibraryFilm, LibraryVersion } from '../model'
import { describe, expect, it, vi } from 'vitest'
import { createApp, defineComponent, h, nextTick, shallowRef } from 'vue'
import { FilmLandscapeCard, FilmPosterCard } from '../components/FilmCard'

function makeVersion(overrides: Partial<LibraryVersion> = {}): LibraryVersion {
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
    ...overrides,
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

  it('renders the rating as a poster badge and keeps it out of the single-line meta', async () => {
    const film = {
      ...makeFilm(),
      title: '一个非常长的电影标题用来确认两行标题不会挤压海报右上角的评分章',
      rating: 9.1,
      genres: ['科幻', '冒险', '悬疑'],
    }
    const root = document.createElement('div')
    document.body.append(root)
    const app = createApp({
      render: () => h(FilmPosterCard, { film, onOpen: vi.fn() }),
    })
    app.mount(root)
    await nextTick()
    const card = root.querySelector<HTMLElement>('.lib-pcard')!
    const open = card.querySelector<HTMLElement>('.lib-pcard__open')!
    expect(card.getAttribute('role')).toBeNull()
    expect(card.getAttribute('aria-label')).toBeNull()
    expect(open.getAttribute('aria-label')).toBe(`${film.title}，2024 · 电影 · 科幻 / 冒险 / 悬疑，9.1 分，查看详情`)
    expect(card.querySelector('.lib-pcard__rate')?.textContent?.replace(/\s+/g, '')).toBe('9.1分')
    expect(card.querySelector('.lib-pcard__title')?.textContent).toBe(film.title)
    expect(card.querySelector('.lib-pcard__meta')?.textContent).toBe('2024 · 电影 · 科幻 / 冒险 / 悬疑')
    expect(card.querySelector('.lib-pcard__meta')?.textContent).not.toContain('9.1')
    app.unmount()
    root.remove()
  })

  it('places a valid code inline before card titles, omits the category in meta and includes it in aria-label', async () => {
    const film = {
      ...makeFilm(),
      mediaKey: 'jav:RBD-827',
      title: 'RBD-827 奴隷ソープに堕とされた人妻16',
      code: 'RBD-827',
      mediaType: 'jav' as const,
      categoryLabel: '番号',
      genres: ['剧情'],
    }
    const root = document.createElement('div')
    document.body.append(root)
    const app = createApp({
      render: () => h(FilmPosterCard, { film, onOpen: vi.fn() }),
    })
    app.mount(root)
    await nextTick()
    const card = root.querySelector<HTMLElement>('.lib-pcard')!
    expect(card.querySelector('.lib-pcard__open')?.getAttribute('aria-label')).toBe('RBD-827 奴隷ソープに堕とされた人妻16，2024 · 剧情，8.6 分，查看详情')
    expect(card.querySelector('.lib-card-code')?.textContent).toBe('RBD-827')
    expect(card.querySelector('.lib-pcard__title')?.textContent).toBe('RBD-827 奴隷ソープに堕とされた人妻16')
    expect(card.querySelector('.lib-pcard__meta')?.textContent).toBe('2024 · 剧情')
    app.unmount()
    root.remove()

    const landscapeRoot = document.createElement('div')
    document.body.append(landscapeRoot)
    const landscapeApp = createApp({
      render: () => h(FilmLandscapeCard, { film, onOpen: vi.fn(), onPlay: vi.fn() }),
    })
    landscapeApp.mount(landscapeRoot)
    await nextTick()
    const landscape = landscapeRoot.querySelector<HTMLElement>('.lib-cwcard')!
    expect(landscape.querySelector('.lib-cwcard__open')?.getAttribute('aria-label')).toBe('RBD-827 奴隷ソープに堕とされた人妻16，2024 · 剧情，8.6 分，查看详情')
    expect(landscape.querySelector('.lib-card-code')?.textContent).toBe('RBD-827')
    expect(landscape.querySelector('.lib-cwcard__title')?.textContent).toBe('RBD-827 奴隷ソープに堕とされた人妻16')
    landscapeApp.unmount()
    landscapeRoot.remove()
  })

  it('prepends a code when the title does not contain it and keeps 番号 in meta without a code', async () => {
    const root = document.createElement('div')
    document.body.append(root)
    const film = {
      ...makeFilm(),
      mediaKey: 'jav:SSIS-001',
      title: '静かな雨の夜に',
      code: 'SSIS-001',
      mediaType: 'jav' as const,
      categoryLabel: '番号',
      genres: ['剧情'],
    }
    const app = createApp({
      render: () => h(FilmPosterCard, { film, onOpen: vi.fn() }),
    })
    app.mount(root)
    await nextTick()
    const card = root.querySelector<HTMLElement>('.lib-pcard')!
    expect(card.querySelector('.lib-pcard__open')?.getAttribute('aria-label')).toBe('SSIS-001 静かな雨の夜に，2024 · 剧情，8.6 分，查看详情')
    expect(card.querySelector('.lib-pcard__title')?.textContent).toBe('SSIS-001 静かな雨の夜に')
    app.unmount()
    root.remove()

    const missingRoot = document.createElement('div')
    document.body.append(missingRoot)
    const missingFilm = {
      ...makeFilm(),
      mediaKey: 'jav:missing',
      title: '温泉宿の記録',
      code: undefined,
      mediaType: 'jav' as const,
      categoryLabel: '番号',
      genres: ['剧情'],
    }
    const missingApp = createApp({
      render: () => h(FilmPosterCard, { film: missingFilm, onOpen: vi.fn() }),
    })
    missingApp.mount(missingRoot)
    await nextTick()
    const missingCard = missingRoot.querySelector<HTMLElement>('.lib-pcard')!
    expect(missingCard.querySelector('.lib-card-code')).toBeNull()
    expect(missingCard.querySelector('.lib-pcard__title')?.textContent).toBe('温泉宿の記録')
    expect(missingCard.querySelector('.lib-pcard__meta')?.textContent).toBe('2024 · 番号 · 剧情')
    expect(missingCard.querySelector('.lib-pcard__open')?.getAttribute('aria-label')).toBe('温泉宿の記録，2024 · 番号 · 剧情，8.6 分，查看详情')
    missingApp.unmount()
    missingRoot.remove()
  })

  it('omits the rating badge and meta rating when a film has no rating', async () => {
    const film = { ...makeFilm(), rating: undefined }
    const root = document.createElement('div')
    document.body.append(root)
    const app = createApp({
      render: () => h(FilmPosterCard, { film, onOpen: vi.fn() }),
    })
    app.mount(root)
    await nextTick()
    expect(root.querySelector('.lib-pcard__rate')).toBeNull()
    expect(root.querySelector('.lib-pcard__meta')?.textContent).toBe('2024 · 电影 · 科幻')
    app.unmount()
    root.remove()
  })

  it('keeps open and play as sibling buttons without nested interactive elements or card roles', async () => {
    const root = document.createElement('div')
    document.body.append(root)
    const app = createApp({
      render: () => h('div', [
        h(FilmPosterCard, { film: makeFilm(), onOpen: vi.fn(), onPlay: vi.fn() }),
        h(FilmLandscapeCard, { film: makeFilm(), onOpen: vi.fn(), onPlay: vi.fn() }),
      ]),
    })
    app.mount(root)
    await nextTick()
    for (const selector of ['.lib-pcard', '.lib-cwcard']) {
      const card = root.querySelector<HTMLElement>(selector)!
      expect(card.getAttribute('role')).toBeNull()
      expect(card.getAttribute('tabindex')).toBeNull()
      const open = card.querySelector<HTMLButtonElement>('.lib-pcard__open')!
      const play = card.querySelector<HTMLButtonElement>('.lib-card-play')!
      expect(open.tagName).toBe('BUTTON')
      expect(play.tagName).toBe('BUTTON')
      expect(open.contains(play)).toBe(false)
      expect(play.contains(open)).toBe(false)
      expect(open.parentElement).toBe(card)
      expect(open.getAttribute('aria-label')).toContain('2024 · 电影 · 科幻')
      expect(open.getAttribute('aria-label')).toContain('8.6 分')
      expect(open.getAttribute('aria-label')).toContain('查看详情')
    }
    app.unmount()
    root.remove()
  })

  it('disables play controls when no version is playable and never shows stale resume metadata', async () => {
    const missing = makeVersion({ fileUid: 'uid-missing', fid: '200', pickCode: 'pick-missing', presence: 'missing' })
    const unplayableFilm = { ...makeFilm(), versions: [missing], defaultVersion: missing, progress: undefined }
    const root = document.createElement('div')
    document.body.append(root)
    const app = createApp({
      render: () => h('div', [
        h(FilmPosterCard, { film: unplayableFilm, onOpen: vi.fn(), onPlay: vi.fn() }),
        h(FilmLandscapeCard, { film: unplayableFilm, onOpen: vi.fn(), onPlay: vi.fn() }),
      ]),
    })
    app.mount(root)
    await nextTick()
    for (const play of root.querySelectorAll<HTMLButtonElement>('.lib-card-play')) {
      expect(play.disabled).toBe(true)
      expect(play.getAttribute('title')).toBe('暂无可播放版本')
    }
    app.unmount()
    root.remove()

    const fallbackFilm = {
      ...makeFilm(),
      versions: [missing, makeVersion()],
      defaultVersion: makeVersion(),
      progress: {
        percent: 42,
        seconds: 2520,
        duration: 7200,
        recent: {} as never,
        version: missing,
      },
    }
    const fallbackRoot = document.createElement('div')
    document.body.append(fallbackRoot)
    const fallbackApp = createApp({
      render: () => h(FilmLandscapeCard, { film: fallbackFilm, onOpen: vi.fn(), onPlay: vi.fn() }),
    })
    fallbackApp.mount(fallbackRoot)
    await nextTick()
    const fallbackPlay = fallbackRoot.querySelector<HTMLButtonElement>('.lib-card-play')!
    expect(fallbackPlay.disabled).toBe(false)
    expect(fallbackPlay.getAttribute('title')).toBe('播放')
    const meta = fallbackRoot.querySelector('.lib-cwcard__meta')?.textContent ?? ''
    expect(meta).toContain('已看 0%')
    expect(meta).not.toContain('还剩')
    expect(meta).not.toContain('42%')
    fallbackApp.unmount()
    fallbackRoot.remove()
  })
})
