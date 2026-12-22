import type { Share } from '@115master/drive115'
import type { ComputedRef, MaybeRefOrGetter, Ref } from 'vue'
import type { Router } from 'vue-router'
import type AvNumberDebugComponent from './AvNumberDebug'
import type FileItemVideoPreviewComponent from './FileItemVideoPreview'
import type { FileItemVideoPreviewHandle } from './FileItemVideoPreview'
import type { GalleryPicture, GalleryRowData } from './gallery'
import type { CoverMode } from '@/components/FileList/scrolling'
import type { PreviewPlayback } from '@/pages/video/data/videoPreviewHandoff'

export interface VideoCoverOptionInput {
  sha1: string
  pickCode: string
  coverNum: number
  duration: number
}

export interface VideoCoverItemView {
  img: string
  width: number
  height: number
  displayed?: boolean
  markDisplayed?: () => void
}

export interface SmartVideoCoverResult {
  videoCover: {
    readonly isReady: boolean
    readonly error: Error | string | undefined
    readonly state: readonly VideoCoverItemView[]
  }
  retry: () => void | Promise<void>
}

export interface FileItemMediaRuntime {
  useSmartVideoCover: (
    options: ComputedRef<VideoCoverOptionInput>,
    config: {
      elementRef: Ref<HTMLElement | undefined>
      visibility: Readonly<Ref<boolean>>
      mode?: Ref<CoverMode>
      additionalVisible?: Readonly<Ref<boolean>>
      scrolling?: Readonly<Ref<boolean>>
      reuseWhileScrolling?: boolean
    },
  ) => SmartVideoCoverResult
  isVideoCoverNotTranscodedError: (error: unknown) => boolean
  prepareVideoIntent: (item: Pick<Share.Entity.FilesItem, 'pc' | 'n' | 'ico'>, mode: 'hover' | 'open') => void
  openVideoFromPreview: (router: Router, playback: PreviewPlayback, recentNavigation?: string) => void | Promise<unknown>
  FileItemVideoPreview: typeof FileItemVideoPreviewComponent
  AvNumberDebug: typeof AvNumberDebugComponent
  useSingleImagePreview: () => (item: Share.Entity.FilesItem) => void
  useActressAvatar: (name: MaybeRefOrGetter<string | undefined>) => Readonly<Ref<string | undefined>>
  useActressAvatars: (names: MaybeRefOrGetter<readonly string[]>) => Readonly<Ref<Readonly<Record<string, string | undefined>>>>
  useFilmGallery: (data: () => GalleryRowData, name: () => string) => {
    pictures: Readonly<Ref<readonly GalleryPicture[]>>
    open: (index: number, trigger: HTMLElement) => void
    fail: (picture: GalleryPicture) => void
  }
}

export type { FileItemVideoPreviewHandle }

let registeredMediaRuntime: FileItemMediaRuntime | undefined

export function registerFileItemMediaRuntime(runtime: FileItemMediaRuntime): void {
  registeredMediaRuntime = runtime
}

export function getFileItemMediaRuntime(): FileItemMediaRuntime | undefined {
  return registeredMediaRuntime
}
