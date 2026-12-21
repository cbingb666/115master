// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, defineComponent, h, onUnmounted } from 'vue'
import { FileListType, FileType, IvType } from '@/pages/home/types'
import {
  clearStayOfficial,
  markStayOfficial,
  OFFICIAL_INTENT_PARAM,
} from '@/utils/defaultEntry'
import { userSettings } from '@/utils/userSettings'

const mocks = vi.hoisted(() => ({
  extInfoMounts: vi.fn(),
  extInfoUnmounts: vi.fn(),
  videoCoverMounts: vi.fn(),
  videoCoverUnmounts: vi.fn(),
  initActressDB: vi.fn(),
  findActress: vi.fn(),
  getImageCache: vi.fn(),
  setImageCache: vi.fn(),
  openOfflineTask: vi.fn(),
  javDBCache: vi.fn(),
  javBusCache: vi.fn(),
  javDBInfo: vi.fn(),
  javBusInfo: vi.fn(),
}))

vi.mock('$', () => ({
  unsafeWindow: {
    Main: { CONFIG: { TopPanelBox: '#top-panel' } },
  },
}))

vi.mock('iconify-icon', () => ({}))

vi.mock('@/pages/home/TopHeaderMod/openOfflineTask', () => ({
  openOfflineTask: mocks.openOfflineTask,
}))

vi.mock('@/pages/home/components/ExtInfo', () => ({
  default: defineComponent({
    name: 'ExtInfoStub',
    props: { avNumber: { type: String, required: true } },
    setup(props) {
      mocks.extInfoMounts(props.avNumber)
      onUnmounted(() => mocks.extInfoUnmounts(props.avNumber))
      return () => h('div', { 'data-ext-info': props.avNumber }, props.avNumber)
    },
  }),
}))

vi.mock('@/pages/home/components/ExtVideoCover', () => ({
  default: defineComponent({
    name: 'ExtVideoCoverStub',
    props: { pickCode: { type: String, required: true } },
    setup(props) {
      mocks.videoCoverMounts(props.pickCode)
      onUnmounted(() => mocks.videoCoverUnmounts(props.pickCode))
      return () => h('div', { 'data-video-cover': props.pickCode }, props.pickCode)
    },
  }),
}))

vi.mock('@/adapters/movieSource/actress', () => ({
  actressFaceDB: {
    init: mocks.initActressDB,
    findActress: mocks.findActress,
  },
}))

vi.mock('@/utils/cache', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/utils/cache')>()
  return {
    ...actual,
    imageCache: {
      ...actual.imageCache,
      get: mocks.getImageCache,
      set: mocks.setImageCache,
    },
  }
})

vi.mock('@/styles/main.css?inline', () => ({ default: '' }))

const { FileItemModLoader } = await import('../FileItemLoader')
const { FileItemModActressInfo } = await import('../FileItemMod/actressInfo')
const { FileItemModExtInfo } = await import('../FileItemMod/extInfo')
const { FileItemModFolderLink } = await import('../FileItemMod/folderLink')
const { FileItemModVideoCover } = await import('../FileItemMod/videoCover')
const { mountFileItemPreview } = await import('../FileItemMod/mountFileItemPreview')
const { TopHeaderMod } = await import('../../TopHeaderMod')

function createItemNode(attrs: Record<string, string>) {
  const li = document.createElement('li')
  for (const [key, value] of Object.entries(attrs)) {
    li.setAttribute(key, value)
  }
  const wrap = document.createElement('div')
  wrap.className = 'file-name-wrap'
  li.append(wrap)
  document.body.append(li)
  return li
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

beforeEach(() => {
  vi.clearAllMocks()
  document.body.replaceChildren()
  localStorage.clear()
  sessionStorage.clear()
  userSettings.value.enableFilelistPreview = true
  userSettings.value.showOfficialMoviePreview = false
  userSettings.value.showOfficialActressAvatar = false
  mocks.initActressDB.mockResolvedValue(undefined)
  mocks.findActress.mockResolvedValue(undefined)
  mocks.getImageCache.mockResolvedValue(null)
})

afterEach(() => {
  document.body.replaceChildren()
  vi.unstubAllGlobals()
  localStorage.clear()
  sessionStorage.clear()
})

describe('official HOME file list preference gates', () => {
  it('keeps normal video cover for all videos when official movie preview is off, and swaps cleanly for recognized codes when on', () => {
    const scrollBox = document.createElement('div')
    const recognizedNode = createItemNode({
      title: 'ABC-123 sample.mp4',
      file_type: FileType.file,
      iv: IvType.Yes,
      pick_code: 'pick-recognized',
      sha1: 'sha-recognized',
    })
    const ordinaryNode = createItemNode({
      title: 'family-trip.mp4',
      file_type: FileType.file,
      iv: IvType.Yes,
      pick_code: 'pick-ordinary',
      sha1: 'sha-ordinary',
    })

    const mods = [FileItemModExtInfo, FileItemModVideoCover]
    const recognizedLoader = new FileItemModLoader(recognizedNode, FileListType.list, scrollBox, mods)
    const ordinaryLoader = new FileItemModLoader(ordinaryNode, FileListType.list, scrollBox, mods)
    void recognizedLoader.load()
    void ordinaryLoader.load()

    expect(recognizedNode.classList.contains('with-ext-video-cover')).toBe(true)
    expect(recognizedNode.classList.contains('with-ext-info')).toBe(false)
    expect(ordinaryNode.classList.contains('with-ext-video-cover')).toBe(true)
    expect(mocks.extInfoMounts).not.toHaveBeenCalled()
    expect(mocks.videoCoverMounts).toHaveBeenCalledTimes(2)

    const coverRoot = recognizedNode.lastElementChild?.shadowRoot?.querySelector('.ext-video-cover-root')
    expect(coverRoot?.getAttribute('data-theme')).toBe('dark')
    expect(coverRoot?.hasAttribute('data-ui-motion')).toBe(true)
    mocks.videoCoverUnmounts.mockImplementationOnce(() => {
      expect(coverRoot?.isConnected).toBe(true)
      expect(coverRoot?.hasAttribute('data-ui-motion')).toBe(false)
      expect(recognizedNode.classList.contains('with-ext-video-cover')).toBe(true)
    })

    userSettings.value.showOfficialMoviePreview = true
    expect(recognizedNode.classList.contains('with-ext-video-cover')).toBe(false)
    expect(recognizedNode.classList.contains('with-ext-info')).toBe(true)
    expect(recognizedNode.querySelectorAll(':scope > div:not(.file-name-wrap)')).toHaveLength(1)
    expect(coverRoot?.isConnected).toBe(false)
    expect(mocks.videoCoverUnmounts).toHaveBeenCalledWith('pick-recognized')
    expect(mocks.extInfoMounts).toHaveBeenCalledExactlyOnceWith('ABC-123')
    expect(ordinaryNode.classList.contains('with-ext-video-cover')).toBe(true)

    userSettings.value.enableFilelistPreview = false
    expect(recognizedNode.classList.contains('with-ext-info')).toBe(false)
    expect(recognizedNode.querySelectorAll(':scope > div:not(.file-name-wrap)')).toHaveLength(0)
    expect(ordinaryNode.classList.contains('with-ext-video-cover')).toBe(false)
    expect(ordinaryNode.querySelectorAll(':scope > div:not(.file-name-wrap)')).toHaveLength(0)
    expect(mocks.extInfoUnmounts).toHaveBeenCalledExactlyOnceWith('ABC-123')

    userSettings.value.enableFilelistPreview = true
    expect(recognizedNode.classList.contains('with-ext-info')).toBe(true)
    expect(recognizedNode.querySelectorAll(':scope > div:not(.file-name-wrap)')).toHaveLength(1)

    userSettings.value.showOfficialMoviePreview = false
    expect(recognizedNode.classList.contains('with-ext-info')).toBe(false)
    expect(recognizedNode.classList.contains('with-ext-video-cover')).toBe(true)
    expect(recognizedNode.querySelectorAll(':scope > div:not(.file-name-wrap)')).toHaveLength(1)

    const mountCountBeforeDestroy = mocks.extInfoMounts.mock.calls.length + mocks.videoCoverMounts.mock.calls.length
    mocks.videoCoverUnmounts.mockClear()
    recognizedLoader.destroy()
    recognizedLoader.destroy()
    ordinaryLoader.destroy()
    expect(mocks.videoCoverUnmounts.mock.calls).toEqual([['pick-recognized'], ['pick-ordinary']])
    expect(recognizedNode.classList.contains('with-ext-video-cover')).toBe(false)
    expect(recognizedNode.querySelectorAll(':scope > div:not(.file-name-wrap)')).toHaveLength(0)

    userSettings.value.showOfficialMoviePreview = true
    userSettings.value.enableFilelistPreview = false
    userSettings.value.enableFilelistPreview = true
    expect(mocks.extInfoMounts.mock.calls.length + mocks.videoCoverMounts.mock.calls.length).toBe(mountCountBeforeDestroy)
  })

  it('removes the host and motion binding when the preview app fails to mount', () => {
    const itemNode = createItemNode({})
    const app = createApp({ render: () => null })
    const error = new Error('preview mount failed')
    let root: Element | undefined
    vi.spyOn(app, 'mount').mockImplementation((target) => {
      if (target instanceof Element)
        root = target
      expect(root?.hasAttribute('data-ui-motion')).toBe(true)
      throw error
    })

    expect(() => mountFileItemPreview({
      itemNode,
      itemClassName: 'with-ext-info',
      rootClassName: 'ext-info-root',
      createVueApp: () => app,
    })).toThrow(error)

    expect(root?.isConnected).toBe(false)
    expect(root?.hasAttribute('data-ui-motion')).toBe(false)
    expect(itemNode.classList.contains('with-ext-info')).toBe(false)
    expect(itemNode.children).toHaveLength(1)
  })

  it('loads official actress avatar only on folders, independent of general preview, and ignores stale pending lookups when disabled', async () => {
    const scrollBox = document.createElement('div')
    const folderNode = createItemNode({
      title: '示例演员',
      file_type: FileType.folder,
      iv: '0',
      pick_code: '',
      sha1: '',
    })
    const fileNode = createItemNode({
      title: '示例演员',
      file_type: FileType.file,
      iv: IvType.Yes,
      pick_code: 'pick-file',
      sha1: 'sha-file',
    })

    const pending = deferred<{ url: string, folder: string, filename: string, timestamp: number } | undefined>()
    mocks.findActress.mockReturnValueOnce(pending.promise)

    userSettings.value.enableFilelistPreview = false
    const folderLoader = new FileItemModLoader(folderNode, FileListType.list, scrollBox, [FileItemModActressInfo])
    const fileLoader = new FileItemModLoader(fileNode, FileListType.list, scrollBox, [FileItemModActressInfo])
    void folderLoader.load()
    void fileLoader.load()

    expect(mocks.findActress).not.toHaveBeenCalled()

    userSettings.value.showOfficialActressAvatar = true
    await vi.waitFor(() => expect(mocks.findActress).toHaveBeenCalledExactlyOnceWith('示例演员'))

    userSettings.value.showOfficialActressAvatar = false
    pending.resolve({ url: 'https://example.test/avatar.jpg', folder: 'mock', filename: 'avatar.jpg', timestamp: 0 })
    await Promise.resolve()
    await Promise.resolve()
    expect(folderNode.classList.contains('with-actress-info')).toBe(false)
    expect(folderNode.querySelector('.actress-info-img')).toBeNull()

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status: 404 })))
    mocks.findActress.mockResolvedValue({ url: 'https://example.test/avatar.jpg', folder: 'mock', filename: 'avatar.jpg', timestamp: 0 })
    userSettings.value.showOfficialActressAvatar = true
    await vi.waitFor(() => expect(folderNode.querySelector<HTMLImageElement>('.actress-info-img')?.src).toBe('https://example.test/avatar.jpg'))
    expect(folderNode.classList.contains('with-actress-info')).toBe(true)
    expect(fileNode.querySelector('.actress-info-img')).toBeNull()

    userSettings.value.showOfficialActressAvatar = false
    expect(folderNode.classList.contains('with-actress-info')).toBe(false)
    expect(folderNode.querySelector('.actress-info-img')).toBeNull()

    folderLoader.destroy()
    fileLoader.destroy()
  })

  it('reacts to cross-tab storage updates in HOME items and TopHeaderMod without write-back', () => {
    const panel = document.createElement('div')
    panel.id = 'top-panel'
    const inner = document.createElement('div')
    panel.append(inner)
    document.body.append(panel)

    const topHeader = new TopHeaderMod()
    const switchBtn = inner.querySelector<HTMLAnchorElement>('.master-preview-switch-btn')!
    expect(switchBtn.classList.contains('active')).toBe(true)

    const scrollBox = document.createElement('div')
    const node = createItemNode({
      title: 'ABC-123 sample.mp4',
      file_type: FileType.file,
      iv: IvType.Yes,
      pick_code: 'pick-sync',
      sha1: 'sha-sync',
    })
    const loader = new FileItemModLoader(node, FileListType.list, scrollBox, [FileItemModExtInfo, FileItemModVideoCover])
    void loader.load()
    expect(node.classList.contains('with-ext-video-cover')).toBe(true)

    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem')
    function writeFromOtherTab(enableFilelistPreview: boolean) {
      const key = '115Master_user_settings'
      const newValue = JSON.stringify({ enableFilelistPreview, showOfficialMoviePreview: true })
      localStorage.setItem(key, newValue)
      setItemSpy.mockClear()
      window.dispatchEvent(new StorageEvent('storage', { key, newValue, storageArea: localStorage }))
      expect(setItemSpy).not.toHaveBeenCalled()
    }

    writeFromOtherTab(true)
    expect(node.classList.contains('with-ext-info')).toBe(true)
    expect(node.classList.contains('with-ext-video-cover')).toBe(false)

    writeFromOtherTab(false)
    expect(switchBtn.classList.contains('active')).toBe(false)
    expect(node.classList.contains('with-ext-info')).toBe(false)

    loader.destroy()
    topHeader.destroy()
    expect(inner.querySelector('.master-preview-switch-btn')).toBeNull()
    expect(inner.querySelector('.master-offline-task-btn')).toBeNull()
  })

  it('attaches official intent param to classic folder links only while staying on official with default entry enabled', () => {
    const scrollBox = document.createElement('div')
    function createFolderItem(cateId: string) {
      const li = createItemNode({
        title: 'Folder',
        file_type: FileType.folder,
        cate_id: cateId,
      })
      const nameWrap = document.createElement('div')
      nameWrap.className = 'file-name'
      const anchor = document.createElement('a')
      anchor.href = 'javascript:;'
      nameWrap.append(anchor)
      li.append(nameWrap)
      return { li, anchor }
    }

    clearStayOfficial()
    userSettings.value.defaultOpenMaster = false
    const regular = createFolderItem('12345')
    const regularLoader = new FileItemModLoader(regular.li, FileListType.list, scrollBox, [FileItemModFolderLink])
    void regularLoader.load()
    expect(regular.anchor.href).toBe('https://115.com/?cid=12345&offset=0&tab=&mode=wangpan')

    markStayOfficial()
    const stayingDisabled = createFolderItem('54321')
    const stayingDisabledLoader = new FileItemModLoader(stayingDisabled.li, FileListType.list, scrollBox, [FileItemModFolderLink])
    void stayingDisabledLoader.load()
    expect(stayingDisabled.anchor.href).toBe('https://115.com/?cid=54321&offset=0&tab=&mode=wangpan')

    userSettings.value.defaultOpenMaster = true
    const staying = createFolderItem('67890')
    const stayingLoader = new FileItemModLoader(staying.li, FileListType.list, scrollBox, [FileItemModFolderLink])
    void stayingLoader.load()
    expect(staying.anchor.href).toBe(`https://115.com/?cid=67890&offset=0&mode=wangpan&${OFFICIAL_INTENT_PARAM}=1`)

    userSettings.value.defaultOpenMaster = false
    regularLoader.destroy()
    stayingDisabledLoader.destroy()
    stayingLoader.destroy()
  })
})
