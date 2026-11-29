import type { Ref } from 'vue'
import { computed, shallowRef } from 'vue'

export interface VideoZoomGeometry {
  viewportWidth: number
  viewportHeight: number
  fittedWidth: number
  fittedHeight: number
}

interface Point {
  x: number
  y: number
}

interface ZoomView extends Point {
  scale: number
}

const DEFAULT_VIEW: ZoomView = { scale: 1, x: 0, y: 0 }
const MAX_SCALE = 4
const ORIGINAL_SCALE_EPSILON = 1e-9
const ZOOM_PER_WHEEL_PIXEL = 0.002

function clampOffset(offset: number, content: number, viewport: number) {
  const limit = (content - viewport) / 2
  return limit > 0 ? Math.min(limit, Math.max(-limit, offset)) : 0
}

function constrainView(view: ZoomView, geometry: VideoZoomGeometry | null): ZoomView {
  if (!geometry)
    return view
  return {
    scale: view.scale,
    x: clampOffset(view.x, geometry.fittedWidth * view.scale, geometry.viewportWidth),
    y: clampOffset(view.y, geometry.fittedHeight * view.scale, geometry.viewportHeight),
  }
}

export function useVideoZoom(geometry: Readonly<Ref<VideoZoomGeometry | null>>) {
  const current = shallowRef(DEFAULT_VIEW)
  const isZoomed = computed(() => current.value.scale > 1)
  const view = computed(() => constrainView(current.value, geometry.value))

  function adjust({ wheelPixels, anchor }: { wheelPixels: number, anchor: Point }) {
    const { scale: previousScale, x, y } = view.value
    const scale = Math.min(MAX_SCALE, Math.max(1, previousScale * Math.exp(-wheelPixels * ZOOM_PER_WHEEL_PIXEL)))
    if (wheelPixels > 0 && scale <= 1 + ORIGINAL_SCALE_EPSILON) {
      reset()
      return
    }
    const ratio = scale / previousScale
    current.value = constrainView({
      scale,
      x: anchor.x + (x - anchor.x) * ratio,
      y: anchor.y + (y - anchor.y) * ratio,
    }, geometry.value)
  }

  function pan(delta: Point) {
    if (!isZoomed.value)
      return
    const { scale, x, y } = view.value
    current.value = constrainView({ scale, x: x + delta.x, y: y + delta.y }, geometry.value)
  }

  function reset() {
    current.value = DEFAULT_VIEW
  }

  return { view, isZoomed, adjust, pan, reset }
}
