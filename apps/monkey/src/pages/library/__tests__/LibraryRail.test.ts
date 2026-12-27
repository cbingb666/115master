// @vitest-environment jsdom
import type { LibraryFilm } from '../model'
import { describe, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, reactive } from 'vue'
import LibraryRail from '../components/LibraryRail'

function makeFilm(index: number): LibraryFilm {
  return {
    mediaKey: `douban:${index}`,
    title: `影片 ${index}`,
    aliases: [],
    mediaType: 'movie',
    categoryLabel: '电影',
    genres: [],
    recordTags: [],
    directors: [],
    actors: [],
    versions: [],
    labelIds: [],
    addedAtMs: index,
  }
}

async function settle() {
  await nextTick()
  await new Promise(resolve => setTimeout(resolve, 0))
}

async function mountRail() {
  const films = reactive([makeFilm(1), makeFilm(2), makeFilm(3)])
  const root = document.createElement('div')
  document.body.append(root)
  const app = createApp({
    render: () => h(LibraryRail, {
      railId: 'all',
      title: '最近加入',
      films,
      onOpen: vi.fn(),
    }),
  })
  app.mount(root)
  await settle()
  const track = root.querySelector<HTMLElement>('.lib-rail')!
  return {
    root,
    track,
    films,
    fades: () => [track.hasAttribute('data-fade-left'), track.hasAttribute('data-fade-right')],
    dispose: () => {
      app.unmount()
      root.remove()
    },
  }
}

function setScrollMetrics(track: HTMLElement, metrics: { scrollWidth: number, clientWidth: number, scrollLeft?: number }) {
  let scrollLeft = metrics.scrollLeft ?? 0
  Object.defineProperty(track, 'scrollWidth', { configurable: true, get: () => metrics.scrollWidth })
  Object.defineProperty(track, 'clientWidth', { configurable: true, get: () => metrics.clientWidth })
  Object.defineProperty(track, 'scrollLeft', {
    configurable: true,
    get: () => scrollLeft,
    set: (value: number) => {
      scrollLeft = value
    },
  })
  const scrollBy = vi.fn()
  Object.defineProperty(track, 'scrollBy', { configurable: true, value: scrollBy })
  return {
    scrollBy,
    setScrollLeft: (value: number) => {
      scrollLeft = value
      track.dispatchEvent(new Event('scroll'))
    },
    setClientWidth: (value: number) => {
      metrics.clientWidth = value
    },
  }
}

describe('library rail arrows and edge fades', () => {
  it('hides arrows when the rail content does not overflow', async () => {
    const view = await mountRail()
    expect(view.root.querySelector('.lib-rail-nav')).toBeNull()
    setScrollMetrics(view.track, { scrollWidth: 300, clientWidth: 300 })
    window.dispatchEvent(new Event('resize'))
    await settle()
    expect(view.root.querySelector('.lib-rail-nav')).toBeNull()
    expect(view.fades()).toEqual([false, false])
    view.dispose()
  })

  it('disables arrows at the edges and hides them again after resizing into fit', async () => {
    const view = await mountRail()
    const metrics = setScrollMetrics(view.track, { scrollWidth: 900, clientWidth: 300 })
    window.dispatchEvent(new Event('resize'))
    await settle()

    const left = () => view.root.querySelector<HTMLButtonElement>('[data-action="rail-scroll"][data-dir="-1"]')!
    const right = () => view.root.querySelector<HTMLButtonElement>('[data-action="rail-scroll"][data-dir="1"]')!
    expect(left()).toBeTruthy()
    expect(left().disabled).toBe(true)
    expect(left().getAttribute('aria-disabled')).toBe('true')
    expect(right().disabled).toBe(false)
    expect(right().title).toBe('向右滚动')
    expect(view.fades()).toEqual([false, true])

    right().click()
    expect(metrics.scrollBy).toHaveBeenCalledTimes(1)
    expect(metrics.scrollBy.mock.calls[0]?.[0]).toMatchObject({ behavior: 'smooth' })
    expect(metrics.scrollBy.mock.calls[0]?.[0]?.left).toBeGreaterThan(0)

    metrics.setScrollLeft(300)
    await settle()
    expect(view.fades()).toEqual([true, true])

    metrics.setScrollLeft(600)
    await settle()
    expect(view.fades()).toEqual([true, false])
    expect(left().disabled).toBe(false)
    expect(right().disabled).toBe(true)
    metrics.scrollBy.mockClear()
    right().click()
    expect(metrics.scrollBy).not.toHaveBeenCalled()
    left().click()
    expect(metrics.scrollBy).toHaveBeenCalledTimes(1)
    expect(metrics.scrollBy.mock.calls[0]?.[0]?.left).toBeLessThan(0)

    metrics.setClientWidth(900)
    window.dispatchEvent(new Event('resize'))
    await settle()
    expect(view.root.querySelector('.lib-rail-nav')).toBeNull()
    expect(view.fades()).toEqual([false, false])
    view.dispose()
  })

  it('remeasures the edges when cards are added or removed without a resize', async () => {
    const view = await mountRail()
    const metrics = { scrollWidth: 300, clientWidth: 300 }
    setScrollMetrics(view.track, metrics)
    metrics.scrollWidth = 400
    view.films.push(makeFilm(4))
    await settle()
    expect(view.fades()).toEqual([false, true])

    metrics.scrollWidth = 300
    view.films.pop()
    await settle()
    expect(view.fades()).toEqual([false, false])
    view.dispose()
  })
})
