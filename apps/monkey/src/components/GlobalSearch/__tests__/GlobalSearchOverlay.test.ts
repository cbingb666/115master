// @vitest-environment jsdom

import type { Share } from '@115master/drive115'
import type { DriveListPage, DriveListRequest } from '@/hooks/useDriveList/query'
import type { LocalFilm, LocalSearchEntry, LocalSearchSnapshot } from '@/mediaLibrary/localSearch'
import { createModalService, ModalHost } from '@115master/ui'
import { createPinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, nextTick } from 'vue'
import { router as applicationRouter } from '@/app/router'
import { useGlobalSearch } from '@/hooks/useGlobalSearch'
import { useSearchPreferences } from '@/hooks/useSearchPreferences'
import { useMediaLibraryStore } from '@/mediaLibrary'
import { Drive115SourceError } from '@/mediaLibrary/driveAdapter'
import { clearFolderHierarchy, folderParentsFor, rememberFolderEdges } from '@/mediaLibrary/folderHierarchy'
import { userSettings } from '@/utils/userSettings'
import GlobalSearchOverlay from '../GlobalSearchOverlay'
import { currentFolderScope } from '../scopeContext'

const mocks = vi.hoisted(() => ({
  searchFiles: vi.fn(),
  getFileInfo: vi.fn(),
  getLabels: vi.fn(),
  mediaState: {
    snapshot: {
      enabled: true,
      indexPhase: 'idle',
      counts: {
        totalFiles: 2,
        presentFiles: 2,
        matched: 1,
        unmatched: 0,
        failed: 0,
      },
    },
    recordRevision: 1,
    currentSourceId: '115:100000001',
    loadLocalSearchSnapshot: vi.fn(),
    subscribeLocalSearchSnapshot: vi.fn(),
    getCurrentSourceId: () => mocks.mediaState.currentSourceId,
  },
}))

vi.mock('@/hooks/useDriveList/query', () => ({
  fetchDriveListPage: mocks.searchFiles,
}))

vi.mock('@/utils/drive115Instance', () => ({
  drive115: {
    file: {
      getFileInfo: mocks.getFileInfo,
    },
    tag: {
      getLabels: mocks.getLabels,
    },
  },
}))

vi.mock('@/mediaLibrary', async () => {
  const { reactive } = await import('vue')
  const state = reactive(mocks.mediaState)
  return {
    emptyLocalSearchSnapshot: (sourceId = '') => ({ sourceId, entries: [], films: [] }),
    useMediaLibraryStore: () => state,
  }
})

vi.mock('@/app/router', async () => {
  const { createMemoryHistory, createRouter } = await import('vue-router')
  return {
    router: createRouter({
      history: createMemoryHistory(),
      routes: [
        { name: 'drive', path: '/drive/:area?/:cid?', component: {} },
        { name: 'video', path: '/video/:pickCode', component: {} },
      ],
    }),
  }
})

const search = useGlobalSearch(applicationRouter)
const preferences = useSearchPreferences()
const sourceId = '115:100000001'
const firstFolder = { cid: '100', name: '视频与字幕', path: '全部文件 / 视频与字幕', fsPath: '/视频与字幕' }

let app: ReturnType<typeof createApp> | undefined
let container: HTMLDivElement | undefined

function emptyPage(items: Share.Entity.FilesItem[] = [], total = items.length): DriveListPage {
  return {
    items,
    total,
    path: [],
    page: 1,
    size: 100,
    order: 'user_ptime',
    asc: 0,
    fcMix: 0,
  } as DriveListPage
}

function remoteFile(id: string, name: string, parentId: string, extra: Record<string, unknown> = {}): Share.Entity.FilesItem {
  return {
    fc: 1,
    fid: id,
    cid: parentId,
    pid: parentId,
    n: name,
    ns: name,
    pc: `pc-${id}`,
    s: '1024',
    t: 1_700_000_000,
    tu: 1_700_000_000,
    ico: name.split('.').pop() ?? 'bin',
    iv: /\.(?:mp4|mkv)$/i.test(name) ? 1 : 0,
    ...extra,
  } as unknown as Share.Entity.FilesItem
}

function remoteFolder(cid: string, name: string, parentId = '0'): Share.Entity.FilesItem {
  return {
    fc: 0,
    cid,
    pid: parentId,
    n: name,
    ns: name,
  } as unknown as Share.Entity.FilesItem
}

function localEntry(overrides: Partial<LocalSearchEntry> = {}): LocalSearchEntry {
  return {
    fid: '260',
    parentId: '100',
    name: '星际远航.2024.1080P.mkv',
    kind: 'video',
    sizeBytes: 2_000,
    modifiedAtMs: 1_700_000_000_000,
    pickCode: 'pc-1080',
    ...overrides,
  }
}

function film(overrides: Partial<LocalFilm> = {}): LocalFilm {
  return {
    mediaKey: 'movie:interstellar:2024',
    title: '星际远航',
    originalTitle: 'Star Voyage',
    aliases: [],
    year: 2024,
    genres: ['科幻', '冒险'],
    actorNames: ['林夏'],
    directors: ['沈星河'],
    rating: 8.6,
    source: 'TMDB',
    posterUrl: '/poster.jpg',
    versions: [
      {
        fid: '260',
        pickCode: 'pc-1080',
        fileName: '星际远航.2024.1080P.mkv',
        sizeBytes: 1_000,
        parentId: '100',
        qualityTags: ['1080P'],
      },
      {
        fid: '266',
        pickCode: 'pc-4k',
        fileName: '星际远航.2024.4K.HDR.mkv',
        sizeBytes: 4_000,
        parentId: '100',
        qualityTags: ['4K', 'HDR'],
      },
    ],
    ...overrides,
  }
}

function snapshot(
  entries: LocalSearchEntry[] = [],
  films: LocalFilm[] = [],
  folderParents?: Readonly<Record<string, string>>,
): LocalSearchSnapshot {
  return { sourceId, entries, films, ...(folderParents ? { folderParents } : {}) }
}

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

const modalService = createModalService({
  messages: { confirm: 'OK', cancel: 'Cancel', inputLabel: 'Input', requiredError: 'Required' },
  onError: () => {},
})

function mountOverlay(folder = firstFolder) {
  currentFolderScope.value = folder
  container = document.createElement('div')
  document.body.append(container)
  const pinia = createPinia()
  app = createApp({
    setup: () => () => h(ModalHost, { service: modalService }, {
      default: () => h(GlobalSearchOverlay),
    }),
  })
  app.use(pinia)
  app.use(applicationRouter)
  app.mount(container)
  return { pinia }
}

function getInput() {
  return document.querySelector<HTMLInputElement>('input[aria-label="全局搜索"]')!
}

function getDialog() {
  return document.querySelector<HTMLDialogElement>('dialog')!
}

async function openOverlay() {
  search.open()
  await vi.waitFor(() => expect(getDialog()?.open).toBe(true))
  await nextTick()
  return getInput()
}

async function typeQuery(value: string) {
  const input = getInput()
  input.value = value
  input.dispatchEvent(new Event('input', { bubbles: true }))
  await nextTick()
}

function pressKey(key: string, options: KeyboardEventInit & { keyCode?: number } = {}) {
  const target = getInput() ?? document
  const event = new KeyboardEvent('keydown', {
    key,
    bubbles: true,
    cancelable: true,
    ...options,
  })
  if (options.keyCode !== undefined)
    Object.defineProperty(event, 'keyCode', { value: options.keyCode })
  target.dispatchEvent(event)
  return event
}

function pressWindowShortcut(shiftKey = false) {
  window.dispatchEvent(new KeyboardEvent('keydown', {
    key: 'k',
    ctrlKey: true,
    shiftKey,
    bubbles: true,
    cancelable: true,
  }))
}

function rows() {
  return [...document.querySelectorAll<HTMLElement>('[role="option"]')]
}

function rowTexts() {
  return rows().map(row => row.textContent?.replace(/\s+/g, ' ').trim() ?? '')
}

function rowByText(text: string) {
  return rows().find(row => row.textContent?.includes(text))
}

function selectedRow() {
  return document.querySelector<HTMLElement>('[role="option"][aria-selected="true"]')
}

async function waitForRow(text: string) {
  await vi.waitFor(() => expect(rowByText(text)?.textContent).toContain(text))
  return rowByText(text)!
}

async function sleep(ms: number) {
  await new Promise(resolve => setTimeout(resolve, ms))
}

beforeEach(async () => {
  Object.defineProperties(HTMLDialogElement.prototype, {
    showModal: {
      configurable: true,
      value(this: HTMLDialogElement) { this.open = true },
    },
    close: {
      configurable: true,
      value(this: HTMLDialogElement) { this.open = false },
    },
  })
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    unobserve() {}
    disconnect() {}
  })
  document.body.replaceChildren()
  clearFolderHierarchy()
  search.close()
  currentFolderScope.value = undefined
  userSettings.value.searchHistory = []
  userSettings.value.searchHistoryLimit = 10

  mocks.searchFiles.mockReset()
  mocks.searchFiles.mockResolvedValue(emptyPage())
  mocks.getFileInfo.mockReset()
  mocks.getFileInfo.mockResolvedValue({ state: false })
  mocks.getLabels.mockReset()
  mocks.getLabels.mockResolvedValue({
    state: true,
    data: { list: [{ id: 'tag-1', name: '演示素材', file_count: 3 }] },
  })
  mocks.mediaState.loadLocalSearchSnapshot.mockReset()
  mocks.mediaState.loadLocalSearchSnapshot.mockResolvedValue(snapshot())
  mocks.mediaState.recordRevision = 1
  mocks.mediaState.currentSourceId = '115:100000001'
  mocks.mediaState.subscribeLocalSearchSnapshot.mockReset()
  mocks.mediaState.subscribeLocalSearchSnapshot.mockReturnValue(() => {})
  mocks.mediaState.snapshot = {
    enabled: true,
    indexPhase: 'idle',
    counts: {
      totalFiles: 2,
      presentFiles: 2,
      matched: 1,
      unmatched: 0,
      failed: 0,
    },
  }
  await applicationRouter.push('/drive/100')
})

afterEach(async () => {
  app?.unmount()
  app = undefined
  container = undefined
  search.close()
  currentFolderScope.value = undefined
  clearFolderHierarchy()
  document.body.replaceChildren()
  Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal')
  Reflect.deleteProperty(HTMLDialogElement.prototype, 'close')
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('入口与范围', () => {
  it('opens and closes with Mod+K and opens current-folder scope with Shift+Mod+K only when a folder is active', async () => {
    mountOverlay(firstFolder)
    pressWindowShortcut()
    await vi.waitFor(() => expect(getDialog()?.open).toBe(true))
    expect(document.querySelector('.gso-scope')?.textContent).toContain('全部文件')
    expect(document.querySelector('.gso-scope')?.textContent).not.toContain('当前：')

    pressWindowShortcut()
    await vi.waitFor(() => expect(getDialog()?.open).toBe(false))

    pressWindowShortcut(true)
    await vi.waitFor(() => expect(getDialog()?.open).toBe(true))
    expect(document.querySelector('.gso-scope')?.textContent).toContain('当前：视频与字幕')

    pressWindowShortcut()
    await vi.waitFor(() => expect(getDialog()?.open).toBe(false))

    currentFolderScope.value = undefined
    pressWindowShortcut(true)
    await vi.waitFor(() => expect(getDialog()?.open).toBe(true))
    expect(document.querySelector('.gso-scope')).toBeNull()
    expect(document.body.textContent).not.toContain('当前：')
  })

  it('toggles scope with Tab and immediately re-searches, and shows no scope pill without a current folder', async () => {
    mountOverlay(firstFolder)
    mocks.searchFiles.mockImplementation(async (request: DriveListRequest) => emptyPage(
      request.cid === '100' ? [remoteFile('261', '演示脚本.txt', '107')] : [remoteFile('262', '全部演示.txt', '0')],
    ))
    await openOverlay()
    expect(document.querySelector('.gso-scope')?.textContent).toContain('全部文件')

    await typeQuery('演示')
    await vi.waitFor(() => expect(mocks.searchFiles).toHaveBeenCalledTimes(1))
    expect(mocks.searchFiles.mock.calls[0]![0]).toMatchObject({ cid: '0', keyword: '演示', search: true })
    await waitForRow('全部演示.txt')

    pressKey('Tab')
    await nextTick()
    expect(document.querySelector('.gso-scope')?.textContent).toContain('当前：视频与字幕')
    // Tab 切换后立即重搜，不等 250ms 防抖。
    await vi.waitFor(() => expect(mocks.searchFiles).toHaveBeenCalledTimes(2))
    expect(mocks.searchFiles.mock.calls[1]![0]).toMatchObject({ cid: '100', keyword: '演示' })
    await waitForRow('演示脚本.txt')
    expect(rowByText('全部演示.txt')).toBeUndefined()
  })
})

describe('本地即时结果与远端合并', () => {
  it('shows local films and nfo immediately, hides duplicate film versions, then merges remote folders/files and tags', async () => {
    mountOverlay()
    const remote = deferred<DriveListPage>()
    mocks.searchFiles.mockReturnValue(remote.promise)
    mocks.getFileInfo.mockImplementation(async ({ cid }: { cid: string }) => {
      if (cid === '501') {
        return {
          state: true,
          data: {
            file_name: '演示目录',
            paths: [
              { file_id: '0', file_name: '全部文件' },
              { file_id: '100', file_name: '视频与字幕' },
            ],
            count: 4,
            folder_count: 1,
          },
        }
      }
      if (cid === '105') {
        return {
          state: true,
          data: {
            file_name: '拍摄素材',
            paths: [
              { file_id: '0', file_name: '全部文件' },
              { file_id: '100', file_name: '视频与字幕' },
            ],
            count: 2,
            folder_count: 0,
          },
        }
      }
      return { state: true, data: { file_name: '脚本', paths: [{ file_id: '0', file_name: '全部文件' }], count: 1 } }
    })
    mocks.mediaState.loadLocalSearchSnapshot.mockResolvedValue(snapshot(
      [
        localEntry({ fid: '260', name: '演示影片.1080P.mkv', pickCode: 'pc-1080' }),
        localEntry({ fid: '266', name: '演示影片.4K.HDR.mkv', pickCode: 'pc-4k' }),
        localEntry({ fid: '267', name: '演示影片.nfo', kind: 'nfo', parentId: '105' }),
      ],
      [film({ mediaKey: 'movie:demo', title: '演示影片' })],
    ))

    await openOverlay()
    await typeQuery('演示')
    /** 本地快照无需等远端搜索：立即可见影片与被收录的 NFO，视频版本不重复。 */
    const filmRow = await waitForRow('演示影片')
    expect(filmRow.textContent).toContain('2024')
    expect(filmRow.textContent).toContain('科幻 / 冒险')
    expect(filmRow.textContent).toContain('2 个版本')
    expect(filmRow.textContent).toContain('8.6')
    expect(filmRow.textContent).toContain('TMDB')
    expect(rowByText('演示影片.nfo')).toBeTruthy()
    expect(rowByText('演示影片.1080P.mkv')).toBeUndefined()
    expect(rowByText('演示影片.4K.HDR.mkv')).toBeUndefined()
    // 有本机结果时只显示底部状态，不显示骨架加载态。
    expect(document.querySelector('.gso-skeleton')).toBeNull()
    expect(document.querySelector('.gso-status')?.textContent).toContain('正在搜索整个网盘')
    expect(mocks.searchFiles).not.toHaveBeenCalled()

    await vi.waitFor(() => expect(mocks.searchFiles).toHaveBeenCalledTimes(1))
    remote.resolve(emptyPage([
      remoteFolder('501', '演示目录', '100'),
      remoteFile('267', '演示影片.nfo', '105', { s: '2048' }),
      remoteFile('261', '演示脚本.txt', '105', { s: '512' }),
    ], 3))
    await waitForRow('演示脚本.txt')
    await vi.waitFor(() => expect(mocks.getLabels).toHaveBeenCalled())
    await waitForRow('#演示素材')

    expect(document.querySelector('[data-group="films"]')?.textContent).toContain('演示影片')
    expect(document.querySelector('[data-group="files"]')?.textContent).toContain('文件与文件夹')
    expect(document.querySelector('[data-group="tags"]')?.textContent).toContain('标签')
    expect(document.body.textContent).not.toContain('正在搜索整个网盘')
    expect(rowByText('演示影片.nfo')?.textContent).toContain('NFO')
    expect(rowTexts().filter(text => text.includes('演示影片.nfo'))).toHaveLength(1)
    expect(rowByText('演示目录')?.textContent).toContain('全部文件 / 视频与字幕')
    expect(rowByText('演示目录')?.textContent).toContain('文件夹')
    await vi.waitFor(() => expect(rowByText('演示脚本.txt')?.textContent).toContain('全部文件 / 视频与字幕 / 拍摄素材'))
    expect(rowByText('演示脚本.txt')?.textContent).toContain('TXT')
    expect(mocks.getFileInfo).toHaveBeenCalledTimes(1)
    expect(mocks.getFileInfo.mock.calls[0]![0]).toEqual({ cid: '105' })
    expect(rowByText('#演示素材')?.textContent).toContain('3 个文件')
    expect(rows()[rows().length - 1]?.textContent).toContain('查看全部文件结果')
  })

  it('uses the remote total and spaced remaining count in the files group', async () => {
    mountOverlay()
    const files = Array.from({ length: 100 }, (_, index) => {
      return remoteFile(String(600 + index), `演示文件 ${String(index).padStart(3, '0')}.txt`, '100')
    })
    mocks.searchFiles.mockResolvedValue(emptyPage(files, 125))
    await openOverlay()
    await typeQuery('演示')
    await waitForRow('演示文件 000.txt')
    await vi.waitFor(() => expect(document.querySelector('[data-group="files"] .gso-group-count')?.textContent).toBe('125'))
    const moreRow = document.querySelector('[data-type="more-files"]')
    expect(moreRow?.textContent).toContain('还有 119 个匹配文件')
    expect(moreRow?.textContent).not.toContain('还有119')
    expect(document.querySelector('[data-type="view-all"]')).toBeTruthy()
  })

  it('resolves nested local films in the current folder from native parent ids when remote fails', async () => {
    mountOverlay(firstFolder)
    mocks.mediaState.loadLocalSearchSnapshot.mockResolvedValue(snapshot([], [film({
      mediaKey: 'movie:nested',
      versions: [{
        fid: '260',
        pickCode: 'pc-1080',
        fileName: '星际远航.2024.1080P.mkv',
        sizeBytes: 1_000,
        parentId: '107',
        qualityTags: ['1080P'],
      }],
    })]))
    mocks.searchFiles.mockRejectedValue(new Error('offline'))
    mocks.getFileInfo.mockResolvedValue({
      state: true,
      data: {
        file_id: '107',
        parent_id: '103',
        file_name: '拍摄素材',
        paths: [
          { file_id: '0', file_name: '全部文件' },
          { file_id: '100', file_name: '视频与字幕' },
          { file_id: '103', file_name: '多格式样例' },
        ],
      },
    })
    pressWindowShortcut(true)
    await vi.waitFor(() => expect(getDialog()?.open).toBe(true))
    await typeQuery('林夏')
    await waitForRow('星际远航')
    expect(mocks.getFileInfo).toHaveBeenCalledWith({ cid: '107' }, expect.anything())
    expect(folderParentsFor(sourceId)).toMatchObject({ 100: '0', 103: '100', 107: '103' })
  })

  it('keeps first-row default selection when faster tags appear before local films', async () => {
    mountOverlay()
    const tags = deferred<unknown>()
    const local = deferred<LocalSearchSnapshot>()
    mocks.getLabels.mockReturnValue(tags.promise)
    mocks.mediaState.loadLocalSearchSnapshot.mockReturnValue(local.promise)
    await openOverlay()
    await typeQuery('星际')
    tags.resolve({
      state: true,
      data: { list: [{ id: 'tag-x', name: '星际素材', file_count: 1 }] },
    })
    await waitForRow('#星际素材')
    await vi.waitFor(() => expect(selectedRow()?.getAttribute('data-type')).toBe('tag'))

    local.resolve(snapshot([], [film()]))
    const filmRow = await waitForRow('星际远航')
    await vi.waitFor(() => expect(selectedRow()).toBe(filmRow))
    expect(rows()[0]?.getAttribute('data-type')).toBe('film')
  })

  it('pins selection after keyboard navigation when new rows arrive above', async () => {
    mountOverlay()
    const remote = deferred<DriveListPage>()
    mocks.searchFiles.mockReturnValue(remote.promise)
    mocks.mediaState.loadLocalSearchSnapshot.mockResolvedValue(snapshot([], [film()]))
    await openOverlay()
    await typeQuery('星际')
    const filmRow = await waitForRow('星际远航')
    await vi.waitFor(() => expect(selectedRow()).toBe(filmRow))

    pressKey('ArrowDown')
    await nextTick()
    expect(selectedRow()?.getAttribute('data-type')).toBe('view-all')
    await vi.waitFor(() => expect(mocks.searchFiles).toHaveBeenCalledTimes(1))
    remote.resolve(emptyPage([remoteFolder('501', '星际目录', '100')]))
    await waitForRow('星际目录')
    expect(rows()[0]?.getAttribute('data-type')).toBe('film')
    expect(selectedRow()?.getAttribute('data-type')).toBe('view-all')
  })

  it('shows the loading skeleton only when there are no local hits', async () => {
    mountOverlay()
    const remote = deferred<DriveListPage>()
    mocks.searchFiles.mockReturnValue(remote.promise)
    await openOverlay()
    await typeQuery('abcxyz')
    await vi.waitFor(() => expect(document.querySelector('.gso-skeleton')).toBeTruthy())
    expect(document.body.textContent).toContain('正在搜索整个网盘')
    expect(rows()).toHaveLength(0)

    remote.resolve(emptyPage())
    await vi.waitFor(() => expect(document.body.textContent).toContain('没有找到「abcxyz」'))
    expect(document.body.textContent).toContain('换个更短的关键词，或只输入片名、文件名的一部分。')
    expect(document.querySelector('.gso-skeleton')).toBeNull()
    // 全部文件范围零结果只给一个下一步，不追加范围恢复入口。
    expect(document.querySelector('[data-type="recovery-scope"]')).toBeNull()
    expect(document.querySelector('[data-type="view-all"]')).toBeNull()
    expect(rows()).toHaveLength(0)
  })

  it('debounces 250ms and aborts the previous remote request when the query changes', async () => {
    mountOverlay()
    const calls: { request: DriveListRequest, signal?: AbortSignal, deferred: ReturnType<typeof deferred<DriveListPage>> }[] = []
    mocks.searchFiles.mockImplementation((request: DriveListRequest, signal?: AbortSignal) => {
      const pending = deferred<DriveListPage>()
      calls.push({ request, signal, deferred: pending })
      return pending.promise
    })
    await openOverlay()

    await typeQuery('星')
    await sleep(80)
    await typeQuery('星际')
    await sleep(80)
    expect(calls).toHaveLength(0)
    await vi.waitFor(() => expect(calls).toHaveLength(1), { timeout: 800 })
    expect(calls[0]!.request.keyword).toBe('星际')
    expect(calls[0]!.signal?.aborted).toBe(false)

    await typeQuery('星际远')
    await vi.waitFor(() => expect(calls).toHaveLength(2), { timeout: 800 })
    expect(calls[0]!.signal?.aborted).toBe(true)
    expect(calls[1]!.request.keyword).toBe('星际远')

    calls[1]!.deferred.resolve(emptyPage([]))
    await vi.waitFor(() => expect(document.body.textContent).toContain('没有找到「星际远」'))
  })
})

describe('错误与零结果恢复', () => {
  it('keeps local results on remote failure and lets keyboard select and retry the retry row', async () => {
    mountOverlay()
    mocks.mediaState.loadLocalSearchSnapshot.mockResolvedValue(snapshot([], [film()]))
    mocks.searchFiles
      .mockRejectedValueOnce(new Error('network down'))
      .mockResolvedValueOnce(emptyPage([remoteFile('261', '星际脚本.txt', '105')]))

    await openOverlay()
    await typeQuery('星际')
    await waitForRow('星际远航')
    await vi.waitFor(() => expect(document.querySelector('[data-type="retry"]')).toBeTruthy())
    // 本机结果仍保留，且重试行在底部。
    expect(rowByText('星际远航')).toBeTruthy()
    expect(rows()[rows().length - 1]?.getAttribute('data-type')).toBe('retry')
    expect(rowByText('重新搜索整个网盘')).toBeTruthy()

    // ↑ 从首项回绕到末尾的重试行，Enter 重试并恢复远端结果。
    pressKey('ArrowUp')
    await nextTick()
    expect(selectedRow()?.getAttribute('data-type')).toBe('retry')
    pressKey('Enter')
    await vi.waitFor(() => expect(mocks.searchFiles).toHaveBeenCalledTimes(2))
    await waitForRow('星际脚本.txt')
    expect(document.querySelector('[data-type="retry"]')).toBeNull()
    expect(rowByText('星际远航')).toBeTruthy()
    expect(getDialog().open).toBe(true)
  })

  it('shows error empty state with a keyboard-selectable retry row when there are no local hits', async () => {
    mountOverlay()
    mocks.searchFiles
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(emptyPage([remoteFile('270', 'abcxyz 文档.txt', '105')]))

    await openOverlay()
    await typeQuery('abcxyz')
    await vi.waitFor(() => expect(document.body.textContent).toContain('网盘搜索没有响应'))
    expect(document.body.textContent).toContain('本机索引里也没有命中。可以重试，或换一个更短的关键词。')
    const retry = document.querySelector<HTMLElement>('[data-type="retry"]')!
    expect(retry).toBeTruthy()
    await vi.waitFor(() => expect(selectedRow()).toBe(retry))

    pressKey('Enter')
    await vi.waitFor(() => expect(mocks.searchFiles).toHaveBeenCalledTimes(2))
    await waitForRow('abcxyz 文档.txt')
    expect(document.querySelector('[data-type="retry"]')).toBeNull()
  })

  it('offers a recovery row in current-folder scope and searches all files on Enter', async () => {
    mountOverlay(firstFolder)
    mocks.searchFiles.mockImplementation(async (request: DriveListRequest) => request.cid === '0'
      ? emptyPage([remoteFile('261', 'abcxyz 文档.txt', '107')])
      : emptyPage())
    pressWindowShortcut(true)
    await vi.waitFor(() => expect(getDialog()?.open).toBe(true))
    await nextTick()
    expect(document.querySelector('.gso-scope')?.textContent).toContain('当前：视频与字幕')

    await typeQuery('abcxyz')
    await vi.waitFor(() => expect(mocks.searchFiles).toHaveBeenCalledTimes(1))
    expect(mocks.searchFiles.mock.calls[0]![0]).toMatchObject({ cid: '100', keyword: 'abcxyz' })

    await waitForRow('在全部文件中搜索「abcxyz」')
    expect(document.body.textContent).toContain('当前只搜了「视频与字幕」及子文件夹')
    expect(document.body.textContent).toContain('现在只搜了「视频与字幕」及子文件夹。')
    expect(selectedRow()?.getAttribute('data-type')).toBe('recovery-scope')

    pressKey('Enter')
    // 切换到全部文件范围并立即重搜，不再等防抖。
    await vi.waitFor(() => expect(mocks.searchFiles).toHaveBeenCalledTimes(2))
    expect(mocks.searchFiles.mock.calls[1]![0]).toMatchObject({ cid: '0', keyword: 'abcxyz' })
    expect(document.querySelector('.gso-scope')?.textContent).toContain('全部文件')
    await waitForRow('abcxyz 文档.txt')
    expect(document.querySelector('[data-type="recovery-scope"]')).toBeNull()
  })
})

describe('键盘、IME 与历史', () => {
  it('moves selection with arrows, activates with Enter and locates with Shift+Enter', async () => {
    mountOverlay()
    mocks.mediaState.loadLocalSearchSnapshot.mockResolvedValue(snapshot([], [film()]))
    await openOverlay()
    await typeQuery('星际')
    const filmRow = await waitForRow('星际远航')
    await vi.waitFor(() => expect(selectedRow()).toBe(filmRow))

    pressKey('ArrowDown')
    await nextTick()
    expect(selectedRow()?.getAttribute('data-type')).toBe('view-all')
    pressKey('ArrowDown')
    await nextTick()
    expect(selectedRow()).toBe(filmRow)
    pressKey('ArrowUp')
    await nextTick()
    expect(selectedRow()?.getAttribute('data-type')).toBe('view-all')

    pressKey('ArrowUp')
    await nextTick()
    expect(selectedRow()).toBe(filmRow)
    pressKey('Enter', { shiftKey: true })
    await vi.waitFor(() => expect(applicationRouter.currentRoute.value.query).toEqual({ locate: '266' }))
    expect(applicationRouter.currentRoute.value.path).toBe('/drive/100')
    expect(getDialog().open).toBe(false)
    expect(preferences.history.value).toEqual(['星际'])
  })

  it('plays the default film version on Enter and uses mouse click for the primary action', async () => {
    mountOverlay()
    mocks.mediaState.loadLocalSearchSnapshot.mockResolvedValue(snapshot([], [film()]))
    await openOverlay()
    await typeQuery('星际')
    const filmRow = await waitForRow('星际远航')
    await vi.waitFor(() => expect(selectedRow()).toBe(filmRow))

    pressKey('Enter')
    await vi.waitFor(() => expect(applicationRouter.currentRoute.value.path).toBe('/video/pc-4k'))
    expect(getDialog().open).toBe(false)
    expect(preferences.history.value).toEqual(['星际'])

    await applicationRouter.push('/drive/100')
    await openOverlay()
    await typeQuery('星际')
    const again = await waitForRow('星际远航')
    await vi.waitFor(() => expect(selectedRow()).toBe(again))
    again.click()
    await vi.waitFor(() => expect(applicationRouter.currentRoute.value.path).toBe('/video/pc-4k'))
  })

  it('handles folder, video, document, tag and view-all actions and remembers unique history', async () => {
    mountOverlay()
    userSettings.value.searchHistory = ['演示', '旧词']
    mocks.mediaState.loadLocalSearchSnapshot.mockResolvedValue(snapshot([
      localEntry({ fid: '270', name: '演示视频.mp4', parentId: '105', pickCode: 'pc-vid' }),
      localEntry({ fid: '267', name: '演示说明.nfo', kind: 'nfo', parentId: '105' }),
    ]))
    mocks.searchFiles.mockResolvedValue(emptyPage([
      remoteFolder('501', '演示目录', '100'),
      remoteFile('261', '演示脚本.txt', '105'),
    ], 3))

    await openOverlay()
    await typeQuery('演示')
    await vi.waitFor(() => expect(mocks.searchFiles).toHaveBeenCalledTimes(1))
    await waitForRow('演示目录')
    await waitForRow('#演示素材')

    // 文件夹 Enter 进入目录。
    rowByText('演示目录')!.click()
    await vi.waitFor(() => expect(applicationRouter.currentRoute.value.path).toBe('/drive/501'))
    expect(preferences.history.value).toEqual(['演示', '旧词'])

    // 视频文件 Enter 播放；NFO 文档 Enter 定位到所在目录。
    await openOverlay()
    await typeQuery('演示')
    await vi.waitFor(() => expect(mocks.searchFiles).toHaveBeenCalledTimes(2))
    await waitForRow('演示视频.mp4')
    const videoRow = rowByText('演示视频.mp4')!
    videoRow.click()
    await vi.waitFor(() => expect(applicationRouter.currentRoute.value.path).toBe('/video/pc-vid'))

    await openOverlay()
    await typeQuery('演示')
    await vi.waitFor(() => expect(mocks.searchFiles).toHaveBeenCalledTimes(3))
    await waitForRow('演示说明.nfo')
    rowByText('演示说明.nfo')!.click()
    await vi.waitFor(() => expect(applicationRouter.currentRoute.value.path).toBe('/drive/105'))
    expect(applicationRouter.currentRoute.value.query).toEqual({ locate: '267' })

    // 标签 Enter 按标签搜索。
    await openOverlay()
    await typeQuery('演示')
    await vi.waitFor(() => expect(mocks.searchFiles).toHaveBeenCalledTimes(4))
    const tagRow = await waitForRow('#演示素材')
    tagRow.click()
    await vi.waitFor(() => expect(applicationRouter.currentRoute.value.path).toBe('/drive/search/0'))
    expect(applicationRouter.currentRoute.value.query).toEqual({ tags: 'tag-1', page: '1' })

    // Cmd/Ctrl+Enter 打开全部结果页。
    await applicationRouter.push('/drive/100')
    await openOverlay()
    await typeQuery('演示')
    await vi.waitFor(() => expect(mocks.searchFiles).toHaveBeenCalledTimes(5))
    await waitForRow('演示目录')
    pressKey('Enter', { ctrlKey: true })
    await vi.waitFor(() => expect(applicationRouter.currentRoute.value.path).toBe('/drive/search/0'))
    expect(applicationRouter.currentRoute.value.query).toEqual({ keyword: '演示', page: '1' })
    expect(preferences.history.value).toEqual(['演示', '旧词'])
  })

  it('opens the view-all results page with the current folder cid when scoped', async () => {
    mountOverlay(firstFolder)
    mocks.mediaState.loadLocalSearchSnapshot.mockResolvedValue(snapshot([], [film({
      mediaKey: 'movie:demo',
      title: '演示影片',
      versions: [{
        fid: '260',
        pickCode: 'pc-demo',
        fileName: '演示影片.1080P.mkv',
        sizeBytes: 1_000,
        parentId: '100',
        qualityTags: ['1080P'],
      }],
    })]))
    pressWindowShortcut(true)
    await vi.waitFor(() => expect(getDialog()?.open).toBe(true))
    await typeQuery('演示')
    const filmRow = await waitForRow('演示影片')
    await vi.waitFor(() => expect(selectedRow()).toBe(filmRow))
    expect(document.querySelector('[data-type="view-all"]')).toBeTruthy()
    pressKey('Enter', { metaKey: true })
    await vi.waitFor(() => expect(applicationRouter.currentRoute.value.path).toBe('/drive/search/100'))
    expect(applicationRouter.currentRoute.value.query).toEqual({ keyword: '演示', page: '1' })
  })

  it('ignores Enter during IME composition and commits only after composition ends', async () => {
    mountOverlay()
    mocks.mediaState.loadLocalSearchSnapshot.mockResolvedValue(snapshot([], [film()]))
    await openOverlay()
    await typeQuery('星际')
    const filmRow = await waitForRow('星际远航')
    await vi.waitFor(() => expect(selectedRow()).toBe(filmRow))

    const input = getInput()
    input.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))
    const composingEnter = pressKey('Enter')
    expect(composingEnter.defaultPrevented).toBe(false)
    await nextTick()
    expect(applicationRouter.currentRoute.value.path).toBe('/drive/100')
    expect(getDialog().open).toBe(true)

    input.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }))
    const keyCodeEnter = pressKey('Enter', { keyCode: 229 })
    expect(keyCodeEnter.defaultPrevented).toBe(false)
    await nextTick()
    expect(applicationRouter.currentRoute.value.path).toBe('/drive/100')
    expect(getDialog().open).toBe(true)

    pressKey('Enter')
    await vi.waitFor(() => expect(applicationRouter.currentRoute.value.path).toBe('/video/pc-4k'))
  })

  it('reselects the first row after Tab scope change even when row keys are unchanged', async () => {
    mountOverlay(firstFolder)
    mocks.mediaState.loadLocalSearchSnapshot.mockResolvedValue(snapshot([], [film()]))
    await openOverlay()
    await typeQuery('星际')
    const filmRow = await waitForRow('星际远航')
    await vi.waitFor(() => expect(selectedRow()).toBe(filmRow))

    pressKey('ArrowDown')
    await nextTick()
    expect(selectedRow()?.getAttribute('data-type')).toBe('view-all')

    pressKey('Tab')
    await nextTick()
    const nextFilmRow = await waitForRow('星际远航')
    await vi.waitFor(() => expect(selectedRow()).toBe(nextFilmRow))
    expect(selectedRow()?.getAttribute('data-type')).toBe('film')

    pressKey('Enter')
    await vi.waitFor(() => expect(applicationRouter.currentRoute.value.path).toBe('/video/pc-4k'))
  })

  it('ignores input events during IME composition and searches only after composition ends', async () => {
    mountOverlay()
    await openOverlay()
    const input = getInput()

    input.value = 'xing'
    const imeInput = new Event('input', { bubbles: true })
    Object.defineProperty(imeInput, 'isComposing', { value: true })
    input.dispatchEvent(imeInput)
    await nextTick()
    expect(document.body.textContent).not.toContain('正在搜索整个网盘')
    expect(document.querySelector('.gso-skeleton')).toBeNull()

    input.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))
    input.dispatchEvent(new Event('input', { bubbles: true }))
    await nextTick()
    expect(document.body.textContent).not.toContain('正在搜索整个网盘')
    for (let index = 0; index < 4; index += 1)
      await sleep(80)
    expect(mocks.searchFiles).not.toHaveBeenCalled()
    expect(rows()).toHaveLength(0)

    input.value = '演示'
    input.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }))
    await vi.waitFor(() => expect(mocks.searchFiles).toHaveBeenCalledTimes(1))
    expect(mocks.searchFiles.mock.calls[0]![0].keyword).toBe('演示')
  })

  it('omits duplicate locate hints for documents and ignores view-all for film metadata matches', async () => {
    mountOverlay()
    mocks.mediaState.loadLocalSearchSnapshot.mockResolvedValue(snapshot([], [film()]))
    mocks.searchFiles.mockImplementation(async (request: DriveListRequest) => request.keyword === '林夏 文档'
      ? emptyPage([remoteFile('261', '林夏 文档.txt', '100')])
      : emptyPage())
    await openOverlay()

    await typeQuery('林夏')
    const filmRow = await waitForRow('星际远航')
    await vi.waitFor(() => expect(selectedRow()).toBe(filmRow))
    await vi.waitFor(() => expect(mocks.searchFiles).toHaveBeenCalledTimes(1))
    expect(document.querySelector('[data-type="view-all"]')).toBeNull()
    expect(document.querySelector('.gso-footer')?.textContent).not.toContain('全部结果')
    pressKey('Enter', { metaKey: true })
    await nextTick()
    expect(applicationRouter.currentRoute.value.path).toBe('/drive/100')

    await typeQuery('林夏 文档')
    const documentRow = await waitForRow('林夏 文档.txt')
    await vi.waitFor(() => expect(selectedRow()).toBe(documentRow))
    const footer = document.querySelector('.gso-footer')?.textContent ?? ''
    expect((footer.match(/定位/g) ?? []).length).toBe(1)
    expect(footer).not.toContain('⇧')
  })

  it('clears the query on the first Escape and closes on the second', async () => {
    mountOverlay()
    mocks.mediaState.loadLocalSearchSnapshot.mockResolvedValue(snapshot([], [film()]))
    await openOverlay()
    await typeQuery('星际')
    await waitForRow('星际远航')

    pressKey('Escape')
    await nextTick()
    expect(getInput().value).toBe('')
    expect(getDialog().open).toBe(true)
    expect(rows().length).toBe(0)
    expect(preferences.history.value).toEqual([])

    pressKey('Escape')
    await vi.waitFor(() => expect(getDialog()?.open).toBe(false))
  })

  it('shows at most five recent searches on an empty query and re-searches on Enter or click', async () => {
    mountOverlay()
    userSettings.value.searchHistory = ['一', '二', '三', '四', '五', '六']
    await openOverlay()
    await vi.waitFor(() => expect(rows()).toHaveLength(5))
    expect(rows().map(row => row.querySelector('.gso-row-title')?.textContent)).toEqual(['一', '二', '三', '四', '五'])
    expect(document.body.textContent).toContain('最近搜索')
    expect(document.body.textContent).not.toContain('六')

    pressKey('ArrowDown')
    await nextTick()
    expect(selectedRow()?.textContent).toContain('二')
    pressKey('Enter')
    await vi.waitFor(() => expect(getInput().value).toBe('二'))
    expect(preferences.history.value).toEqual(['二', '一', '三', '四', '五', '六'])
    await vi.waitFor(() => expect(mocks.searchFiles).toHaveBeenCalledTimes(1))
    expect(mocks.searchFiles.mock.calls[0]![0].keyword).toBe('二')

    pressKey('Escape')
    await nextTick()
    const clickRow = await waitForRow('一')
    clickRow.click()
    await vi.waitFor(() => expect(getInput().value).toBe('一'))
    expect(preferences.history.value).toEqual(['一', '二', '三', '四', '五', '六'])
    await vi.waitFor(() => expect(mocks.searchFiles).toHaveBeenCalledTimes(2))
    expect(mocks.searchFiles.mock.calls[1]![0].keyword).toBe('一')
  })

  it('hides recent searches when the history limit is zero and shows the empty prompt', async () => {
    mountOverlay()
    userSettings.value.searchHistoryLimit = 0
    userSettings.value.searchHistory = ['历史词']
    await openOverlay()
    expect(rows()).toHaveLength(0)
    expect(document.body.textContent).toContain('搜索影片、文件或标签')
    expect(document.body.textContent).toContain('输入片名、文件名、演员、类型或年份的一部分。')
    expect(document.body.textContent).not.toContain('历史词')
  })

  it('fetches item counts only for up to three visible folder rows and deduplicates/caches them', async () => {
    mountOverlay()
    mocks.searchFiles.mockResolvedValue(emptyPage([
      remoteFolder('501', '多格式样例', '100'),
      remoteFolder('502', '多格式样例 二', '100'),
      remoteFolder('503', '多格式样例 三', '100'),
      remoteFolder('504', '多格式样例 四', '100'),
    ]))
    mocks.getFileInfo.mockImplementation(async ({ cid }: { cid: string }) => ({
      state: true,
      data: {
        file_id: cid,
        file_name: '多格式样例',
        parent_id: '100',
        count: 4,
        folder_count: 2,
        paths: [
          { file_id: '0', file_name: '全部文件' },
          { file_id: '100', file_name: '视频与字幕' },
        ],
      },
    }))
    await openOverlay()
    await typeQuery('多格式样例')
    const firstRow = await waitForRow('多格式样例')
    await vi.waitFor(() => expect(firstRow.textContent).toContain('6 项'))
    await vi.waitFor(() => expect(mocks.getFileInfo).toHaveBeenCalledTimes(3), { timeout: 4000 })
    expect(mocks.getFileInfo.mock.calls.map(call => call[0])).toEqual([
      { cid: '501' },
      { cid: '502' },
      { cid: '503' },
    ])
    expect(rowByText('多格式样例 四')).toBeUndefined()
    expect(firstRow.querySelector('.gso-row-sub')?.textContent).toContain('6 项')
  })

  it('fills item counts for a folder after a descendant lookup cached only its ancestor path', async () => {
    mountOverlay()
    mocks.searchFiles.mockImplementation(async (request: DriveListRequest) => {
      if (request.keyword === '子目录')
        return emptyPage([remoteFolder('502', '子目录', '100')])
      return emptyPage([remoteFolder('501', '父目录', '100')])
    })
    mocks.getFileInfo.mockImplementation(async ({ cid }: { cid: string }) => {
      if (cid === '502') {
        return {
          state: true,
          data: {
            file_id: '502',
            parent_id: '501',
            file_name: '子目录',
            paths: [
              { file_id: '0', file_name: '全部文件' },
              { file_id: '501', file_name: '父目录' },
            ],
            count: 4,
            folder_count: 1,
          },
        }
      }
      return {
        state: true,
        data: {
          file_id: '501',
          parent_id: '100',
          file_name: '父目录',
          paths: [
            { file_id: '0', file_name: '全部文件' },
            { file_id: '100', file_name: '视频与字幕' },
          ],
          count: 8,
          folder_count: 1,
        },
      }
    })
    await openOverlay()
    await typeQuery('子目录')
    const childRow = await waitForRow('子目录')
    await vi.waitFor(() => expect(childRow.textContent).toContain('5 项'))
    expect(mocks.getFileInfo.mock.calls.map(call => call[0])).toEqual([{ cid: '502' }])

    await typeQuery('父目录')
    const parentRow = await waitForRow('父目录')
    await vi.waitFor(() => expect(mocks.getFileInfo).toHaveBeenCalledTimes(2), { timeout: 4000 })
    expect(mocks.getFileInfo.mock.calls.map(call => call[0])).toEqual([
      { cid: '502' },
      { cid: '501' },
    ])
    await vi.waitFor(() => expect(parentRow.textContent).toContain('9 项'))
  })

  it('retries a failed folder meta once when a new result row changes the demand set', async () => {
    let notify: ((next: LocalSearchSnapshot) => void) | undefined
    mocks.mediaState.subscribeLocalSearchSnapshot.mockImplementation((listener: (next: LocalSearchSnapshot) => void) => {
      notify = listener
      return () => {}
    })
    mountOverlay()
    mocks.searchFiles.mockResolvedValue(emptyPage([remoteFolder('105', '星际目录', '100')]))
    let attempts = 0
    mocks.getFileInfo.mockImplementation(async () => {
      attempts += 1
      if (attempts === 1)
        throw new Error('temporary failure')
      return {
        state: true,
        data: {
          file_id: '105',
          parent_id: '100',
          file_name: '星际目录',
          paths: [
            { file_id: '0', file_name: '全部文件' },
            { file_id: '100', file_name: '视频与字幕' },
          ],
          count: 7,
          folder_count: 1,
        },
      }
    })
    await openOverlay()
    await typeQuery('星际')
    const folderRow = await waitForRow('星际目录')
    await vi.waitFor(() => expect(mocks.getFileInfo).toHaveBeenCalledTimes(1), { timeout: 4000 })

    await vi.waitFor(() => expect(notify).toBeTypeOf('function'))
    notify!(snapshot([], [film()]))
    await waitForRow('星际远航')
    await vi.waitFor(() => expect(mocks.getFileInfo).toHaveBeenCalledTimes(2), { timeout: 4000 })
    await vi.waitFor(() => expect(folderRow.textContent).toContain('8 项'))
  })

  it('keeps nested local films and nfo visible offline when scan persisted folder edges', async () => {
    rememberFolderEdges(sourceId, [['103', '100'], ['107', '103']])
    mountOverlay(firstFolder)
    mocks.mediaState.loadLocalSearchSnapshot.mockResolvedValue(snapshot([
      localEntry({ fid: '267', name: '星际花絮.nfo', kind: 'nfo', parentId: '107' }),
    ], [film({
      mediaKey: 'movie:nested',
      versions: [{
        fid: '260',
        pickCode: 'pc-1080',
        fileName: '星际远航.2024.1080P.mkv',
        sizeBytes: 1_000,
        parentId: '107',
        qualityTags: ['1080P'],
      }],
    })]))
    mocks.searchFiles.mockRejectedValue(new Error('offline'))
    pressWindowShortcut(true)
    await vi.waitFor(() => expect(getDialog()?.open).toBe(true))
    await typeQuery('星际')
    await waitForRow('星际远航')
    await waitForRow('星际花絮.nfo')
    expect(rowByText('星际远航')).toBeTruthy()
  })

  it('updates open search results when a background local snapshot refresh completes', async () => {
    let notify: ((next: LocalSearchSnapshot) => void) | undefined
    mocks.mediaState.subscribeLocalSearchSnapshot.mockImplementation((listener: (next: LocalSearchSnapshot) => void) => {
      notify = listener
      return () => {}
    })
    mountOverlay()
    await openOverlay()
    await typeQuery('星际')
    await vi.waitFor(() => expect(notify).toBeTypeOf('function'))
    expect(rowByText('星际远航')).toBeUndefined()
    notify!(snapshot([], [film()]))
    await waitForRow('星际远航')
  })

  it('shows a rate-limit message, keeps retry usable during cooldown and resets after account switch', async () => {
    mocks.searchFiles.mockRejectedValueOnce(new Drive115SourceError(
      'network',
      '网盘请求过于频繁',
      undefined,
      60_000,
      { rateLimited: true, retryable: true },
    ))
    mountOverlay()
    await openOverlay()
    await typeQuery('演示')
    const retryRow = await waitForRow('请求过于频繁')
    expect(mocks.searchFiles).toHaveBeenCalledTimes(1)
    expect(retryRow.textContent).toContain('请求过于频繁，稍后再试')
    expect(retryRow.textContent).toContain('稍后按 Enter 重试')

    retryRow.click()
    await nextTick()
    await sleep(20)
    expect(mocks.searchFiles).toHaveBeenCalledTimes(1)
    expect(rowByText('请求过于频繁')?.textContent).toContain('请求过于频繁，稍后再试')

    mocks.searchFiles.mockResolvedValue(emptyPage([remoteFile('900', '新账号演示.txt', '0')]))
    const mediaState = useMediaLibraryStore() as unknown as typeof mocks.mediaState
    mediaState.currentSourceId = '115:100000002'
    mediaState.recordRevision = 2
    await vi.waitFor(() => expect(mocks.searchFiles).toHaveBeenCalledTimes(2))
    await waitForRow('新账号演示.txt')
  })
})
