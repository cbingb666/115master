// @vitest-environment jsdom
import type { LibraryFilm, LibraryVersion } from '../model'
import { PopupHost } from '@115master/ui'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, reactive } from 'vue'
import VersionCard from '../components/VersionCard'

function makeVersion(overrides: Partial<LibraryVersion> = {}): LibraryVersion {
  return {
    fileUid: 'uid-1',
    fid: '100',
    sourceId: '115:1',
    fileName: '星际远航.2024.mkv',
    extension: 'mkv',
    formatLabel: 'MKV',
    sizeBytes: 1_000,
    parentNativeId: '10',
    pickCode: 'pick-a',
    durationSec: 7200,
    qualityTags: ['4K'],
    presence: 'present',
    ...overrides,
  }
}

const mocks = vi.hoisted(() => ({
  actions: {
    showItemInfo: vi.fn(),
    renameItem: vi.fn(async () => false),
    tagBatch: vi.fn(async (_items: Array<{ fid?: string, n?: string, fl?: unknown[] }>) => {}),
    starBatch: vi.fn(async (_items: Array<{ m?: number }>) => true),
    moveBatch: vi.fn(async () => ({ success: false })),
    deleteBatch: vi.fn(async () => false),
    lastOptions: undefined as undefined | { onTagApplied?: () => Promise<void> | void },
  },
  data: {
    reloadFolderLabels: vi.fn(async () => {}),
    refresh: vi.fn(async () => {}),
    setVersionStarred: vi.fn(),
  },
  media: {
    triggerIncrementalSync: vi.fn(async () => {}),
  },
}))

vi.mock('@/hooks/useDriveAction', () => ({
  useDriveAction: (options?: { onTagApplied?: () => Promise<void> | void }) => {
    mocks.actions.lastOptions = options
    return mocks.actions
  },
}))
vi.mock('@/mediaLibrary', async () => {
  const { reactive: reactiveValue } = await import('vue')
  return { useMediaLibraryStore: () => reactiveValue(mocks.media) }
})
vi.mock('@/pages/library/store', async () => {
  const { reactive: reactiveValue } = await import('vue')
  return { useLibraryDataStore: () => reactiveValue(mocks.data) }
})

async function settle() {
  await nextTick()
  await new Promise(resolve => setTimeout(resolve, 0))
}

async function mountCard(versionOverrides: Partial<LibraryVersion> = {}) {
  const version = reactive(makeVersion(versionOverrides))
  const film: LibraryFilm = {
    mediaKey: 'douban:1',
    title: '星际远航',
    aliases: [],
    year: 2024,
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
  }
  const onPlay = vi.fn()
  const onLocate = vi.fn()
  const onOpenFolder = vi.fn()
  const root = document.createElement('div')
  document.body.append(root)
  const app = createApp({
    render: () => h(PopupHost, null, {
      default: () => h(VersionCard, {
        film,
        version,
        labels: [{ id: '1', name: '演示素材', color: '#2670FC' }],
        onPlay,
        onLocate,
        onOpenFolder,
      }),
    }),
  })
  app.mount(root)
  await settle()
  return {
    root,
    version,
    onPlay,
    onLocate,
    onOpenFolder,
    dispose: () => {
      app.unmount()
      root.remove()
    },
  }
}

async function openMenu() {
  const button = document.querySelector<HTMLButtonElement>('[data-action="manage-file"]')!
  button.click()
  await settle()
}

function menuItem(id: string): HTMLButtonElement {
  const item = document.querySelector<HTMLButtonElement>(`[data-ui-action-menu-item="${id}"]`)
  expect(item, `menu item ${id}`).toBeTruthy()
  return item!
}

describe('library version card actions', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.actions.starBatch.mockResolvedValue(true)
    mocks.actions.lastOptions = undefined
    mocks.data.setVersionStarred.mockImplementation((_uid: string, starred: boolean) => {
      // tests update the reactive version via closures when needed
      void starred
    })
    Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: () => null })
    HTMLElement.prototype.scrollIntoView = () => {}
    document.body.replaceChildren()
  })

  it('reloads labels and library data only after tag application succeeds', async () => {
    const view = await mountCard()
    expect(typeof mocks.actions.lastOptions?.onTagApplied).toBe('function')
    await openMenu()
    menuItem('tag').click()
    await settle()
    expect(mocks.actions.tagBatch).toHaveBeenCalledTimes(1)
    expect(mocks.actions.tagBatch.mock.calls[0]?.[0]).toHaveLength(1)
    expect(mocks.actions.tagBatch.mock.calls[0]?.[0]?.[0]).toMatchObject({
      fid: '100',
      n: '星际远航.2024.mkv',
      fl: [{ id: '1', name: '演示素材' }],
    })
    await mocks.actions.lastOptions?.onTagApplied?.()
    expect(mocks.data.reloadFolderLabels).toHaveBeenCalledWith(['10'])
    expect(mocks.data.refresh).toHaveBeenCalledTimes(1)
    view.dispose()
  })

  it('opens only the containing drive folder from the manage menu while locate keeps highlighting', async () => {
    const view = await mountCard()
    await openMenu()
    menuItem('open-drive').click()
    await settle()
    expect(view.onOpenFolder).toHaveBeenCalledWith(view.version)
    expect(view.onLocate).not.toHaveBeenCalled()

    await openMenu()
    menuItem('locate').click()
    await settle()
    expect(view.onLocate).toHaveBeenCalledWith(view.version)

    await openMenu()
    menuItem('play').click()
    await settle()
    expect(view.onPlay).toHaveBeenCalledWith(view.version)
    view.dispose()
  })

  it('initializes the star menu label from the version and writes successful toggles back', async () => {
    const view = await mountCard({ starred: true })
    mocks.data.setVersionStarred.mockImplementation((_uid: string, starred: boolean) => {
      view.version.starred = starred ? true : undefined
    })
    await openMenu()
    expect(menuItem('star').textContent).toContain('取消收藏')
    menuItem('star').click()
    await settle()
    expect(mocks.actions.starBatch.mock.calls[0]?.[0]?.[0]?.m).toBe(1)
    expect(mocks.data.setVersionStarred).toHaveBeenCalledWith('uid-1', false)
    expect(view.version.starred).toBeUndefined()

    await openMenu()
    expect(menuItem('star').textContent).toContain('收藏')
    expect(menuItem('star').textContent).not.toContain('取消收藏')
    menuItem('star').click()
    await settle()
    expect(mocks.actions.starBatch.mock.calls[1]?.[0]?.[0]?.m).toBe(0)
    expect(mocks.data.setVersionStarred).toHaveBeenLastCalledWith('uid-1', true)

    mocks.actions.starBatch.mockResolvedValueOnce(false)
    mocks.data.setVersionStarred.mockClear()
    view.version.starred = undefined
    await openMenu()
    menuItem('star').click()
    await settle()
    expect(mocks.data.setVersionStarred).not.toHaveBeenCalled()
    view.dispose()
  })

  it.each([
    ['missing', { presence: 'missing' as const }],
    ['pickCode-less', { pickCode: undefined }],
  ])('disables row and menu play/locate for %s versions', async (_name, overrides) => {
    const view = await mountCard(overrides)
    const play = view.root.querySelector<HTMLButtonElement>('[data-action="play-file"]')!
    const locate = view.root.querySelector<HTMLButtonElement>('[data-action="locate"]')!
    expect(play.disabled).toBe(true)
    expect(locate.disabled).toBe(true)
    await openMenu()
    expect(menuItem('play').disabled).toBe(true)
    expect(menuItem('locate').disabled).toBe(true)
    view.dispose()
  })
})
