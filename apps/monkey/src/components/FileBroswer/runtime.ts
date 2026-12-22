import type { Api, Core, Share } from '@115master/drive115'
import type { InjectionKey, Ref } from 'vue'
import type { GalleryRowData } from '@/components/FileItem/gallery'
import type { FileViewport } from '@/components/FileList/anchor'
import type { DriveView } from '@/components/FileViewType/driveViews'
import type { DriveListMode } from '@/hooks/useDriveListMode'
import { hasInjectionContext, inject, provide } from 'vue'

export interface DriveListClient {
  getFiles: (params: Api.FileApi.Req.GetFiles, signal?: AbortSignal) => Promise<Core.Drive115Response<Api.FileApi.Res.Files>>
  getFilesWithFallback: (params: Api.FileApi.Req.GetFiles, signal?: AbortSignal) => Promise<Core.Drive115Response<Api.FileApi.Res.Files>>
  searchFiles: (params: Api.FileApi.Req.GetFilesSearch, signal?: AbortSignal) => Promise<Core.Drive115Response<Api.FileApi.Res.GetFilesSearch>>
  setFilesOrder: (params: Api.FileApi.Req.PostFilesOrder) => Promise<Core.Drive115Response<Api.FileApi.Res.PostFilesOrder>>
}

export interface FileBrowserGalleryList {
  active: boolean
  viewType: DriveView
  items: Share.Entity.FilesItem[]
  loading: boolean
  error?: unknown
  total: number
  nav: { area: string, cid: string }
  query: { keyword: string }
}

export interface FileBrowserGalleryBindings {
  viewType: Ref<DriveView>
  version: Readonly<Ref<string>>
  onViewport: (viewport: FileViewport) => void
  row: (item: Share.Entity.FilesItem) => GalleryRowData
}

export interface FileBrowserActionBindings {
  newFolder: (pid: string) => Promise<boolean>
  renameItem: (item: Share.Entity.FilesItem) => Promise<string | false>
  deleteBatch: (pid: string, items: Share.Entity.FilesItem[]) => Promise<boolean>
  showItemInfo: (item: Share.Entity.FilesItem) => void
  showFeedback: (filename: string) => void
}

export interface FileBrowserRuntime {
  /** 站外模式标记：用于隔离仅站内生效的演员头像、全局滚动属性和 data:image 图标。 */
  readonly offsite?: boolean
  readonly driveList: DriveListClient
  readonly usePageSize: () => Ref<number>
  readonly useLoadMode: () => Ref<DriveListMode>
  readonly useLayout: () => Ref<DriveView>
  readonly setupPage?: () => void
  readonly useRootScroll?: (isActive: () => boolean) => void
  readonly useLocationAvatars?: (names: () => readonly string[]) => Readonly<Ref<Readonly<Record<string, string | undefined>>>>
  readonly useHeaderAvatar?: (name: () => string | undefined) => Readonly<Ref<string | undefined>>
  readonly useGallery?: (options: {
    list: FileBrowserGalleryList
    blocked: () => boolean
    filmOpen: Ref<boolean>
  }) => FileBrowserGalleryBindings
  readonly useActions: (options: {
    active: () => boolean
    isMobile: () => boolean
    onOpenLocation: (cid: string) => void
  }) => FileBrowserActionBindings
}

export const fileBrowserRuntimeKey: InjectionKey<FileBrowserRuntime> = Symbol('fileBrowserRuntime')

export function provideFileBrowserRuntime(runtime: FileBrowserRuntime): void {
  provide(fileBrowserRuntimeKey, runtime)
}

export function useFileBrowserRuntime(): FileBrowserRuntime | undefined {
  return hasInjectionContext() ? inject(fileBrowserRuntimeKey, undefined) : undefined
}
