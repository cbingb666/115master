export type LightboxOriginalState
  = | { status: 'loading' | 'ready' | 'preview' }
    | { status: 'error', error: unknown }

type Original = string | HTMLImageElement | undefined
export type LightboxOriginalSource = string | ((signal: AbortSignal) => Original | Promise<Original>)

export type LightboxSlide = (
  | {
    kind: 'image'
    src: string
    downloadFilename?: string
    /** Return a URL, an already loaded image to mount directly, or undefined to keep the preview. The caller owns object URLs. */
    originalSrc?: LightboxOriginalSource
  }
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
  /** Update layout and zoom bounds. Slides with an original keep their first decoded source's layout size. */
  updateControls: () => void
}

export interface LightboxInstance {
  readonly element: HTMLElement
  readonly index: number
  readonly image: LightboxImage | undefined
  goTo: (index: number) => void
  /** Inserting before the current slide preserves its content, zoom and focus. */
  insert: (at: number, slides: readonly LightboxSlide[]) => void
  /** Reusing the selected slide object keeps its zoom and pan. */
  setSlides: (slides: readonly LightboxSlide[], index: number) => void
  getThumbnail: (index: number) => HTMLImageElement | undefined
  /** Stop a pending original and keep the preview. An already displayed original stays in place. */
  cancelOriginal: () => void
  close: () => void
  destroy: () => void
}

export interface LightboxOptions {
  startIndex?: number
  trigger?: HTMLElement
  zoomFrom?: HTMLImageElement
  loop?: boolean
  thumbnails?: boolean
  /** Preload original sources for neighboring images. Defaults to true. */
  preloadOriginals?: boolean
  download?: boolean | (() => void)
  fullscreen?: boolean
  /** Allow fitting a small source to the viewport once its longest edge reaches this size. */
  upscaleImagesFrom?: number
  /** Click zoom multiplier relative to the fitted size. Must be finite and at least 1. */
  clickZoom?: number
  transition?: 'fade' | 'zoom' | 'none'
  slideTransition?: 'fade' | 'none'
  className?: string
  navigation?: 'custom' | 'default'
  /** Replaces the lightbox shortcuts, including native Escape dismissal. */
  onKeydown?: (event: KeyboardEvent) => void
  /** Called before a virtual thumbnail requests its source, including on remount. */
  resolveThumbnail?: (index: number, image: HTMLImageElement) => string | undefined
  toolbarStart?: (container: HTMLElement) => void
  onReady?: (api: LightboxInstance) => void
  onChange?: (api: LightboxInstance, previousIndex: number) => void
  /**
   * Reports ready after display, preview when skipped or cancelled, and error on failure.
   * Leaving the slide or closing the lightbox aborts the signal and suppresses late results.
   */
  onOriginalChange?: (api: LightboxInstance, state: LightboxOriginalState, signal: AbortSignal) => void
  onZoom?: (zoomed: boolean) => void
  onThumbnailBrowse?: (first: number, last: number, direction: -1 | 1, newGesture?: boolean) => void
  onClose?: () => void
  onDestroy?: () => void
}
