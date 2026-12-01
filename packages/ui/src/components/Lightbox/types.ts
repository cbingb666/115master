export type LightboxSlide = (
  | { kind: 'image', src: string, downloadFilename?: string }
  | { kind: 'custom', render: (container: HTMLElement) => void | (() => void) }
) & { alt?: string, thumbnail?: string }

export interface LightboxImage {
  readonly element: HTMLImageElement
  /** Overlays inside this layer follow the displayed pixels during zoom and pan. */
  readonly viewport: HTMLElement
  readonly state: 'loading' | 'ready' | 'error' | 'destroyed'
  whenReady: (signal: AbortSignal) => Promise<void>
  /** Replaces an image that is still loading or failed its first load. */
  setPendingImage: (src: string) => boolean
  updateControls: () => void
}

export interface LightboxInstance {
  readonly element: HTMLElement
  readonly index: number
  readonly image: LightboxImage | undefined
  goTo: (index: number) => void
  /** Inserting before the current slide preserves its content, zoom and focus. */
  insert: (at: number, slides: readonly LightboxSlide[]) => void
  getThumbnail: (index: number) => HTMLImageElement | undefined
  close: () => void
  destroy: () => void
}

export interface LightboxOptions {
  startIndex?: number
  trigger?: HTMLElement
  zoomFrom?: HTMLImageElement
  loop?: boolean
  thumbnails?: boolean
  download?: boolean
  fullscreen?: boolean
  /** Allow fitting a small source to the viewport once its longest edge reaches this size. */
  upscaleImagesFrom?: number
  transition?: 'fade' | 'zoom' | 'none'
  slideTransition?: 'fade' | 'none'
  className?: string
  navigation?: 'custom' | 'default'
  /** Called before a virtual thumbnail requests its source, including on remount. */
  resolveThumbnail?: (index: number, image: HTMLImageElement) => string | undefined
  toolbarStart?: (container: HTMLElement) => void
  onReady?: (api: LightboxInstance) => void
  onChange?: (api: LightboxInstance, previousIndex: number) => void
  onZoom?: (zoomed: boolean) => void
  onThumbnailBrowse?: (first: number, last: number, direction: -1 | 1, newGesture?: boolean) => void
  onClose?: () => void
  onDestroy?: () => void
}
