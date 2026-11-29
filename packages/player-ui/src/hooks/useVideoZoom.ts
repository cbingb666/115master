import type { Ref } from 'vue'
import { useReducedMotion } from '@115master/ui'
import { computed, onScopeDispose, shallowRef } from 'vue'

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
const WHEEL_RESPONSE_MS = 26
const PAN_RESPONSE_MS = 11
const SETTLE_DISTANCE_PX = 0.1

function clampOffset(offset: number, content: number, viewport: number): number {
  const limit = (content - viewport) / 2
  return limit > 0 ? Math.min(limit, Math.max(-limit, offset)) : 0
}

function constrainView(view: ZoomView, geometry: VideoZoomGeometry | null): ZoomView {
  if (view.scale === 1)
    return DEFAULT_VIEW
  if (!geometry)
    return view
  return {
    scale: view.scale,
    x: clampOffset(view.x, geometry.fittedWidth * view.scale, geometry.viewportWidth),
    y: clampOffset(view.y, geometry.fittedHeight * view.scale, geometry.viewportHeight),
  }
}

export function useVideoZoom(geometry: Readonly<Ref<VideoZoomGeometry | null>>) {
  const reducedMotion = useReducedMotion()
  const renderedView = shallowRef(DEFAULT_VIEW)
  const requestedView = shallowRef(DEFAULT_VIEW)
  const isZoomed = computed(() => requestedView.value.scale > 1)
  const view = computed(() => constrainView(renderedView.value, geometry.value))
  const constrainedTarget = computed(() => constrainView(requestedView.value, geometry.value))
  let frame: number | undefined
  let previousFrameTime = 0
  let responseMs = WHEEL_RESPONSE_MS

  function cancelFrame() {
    if (frame === undefined)
      return
    cancelAnimationFrame(frame)
    frame = undefined
  }

  function settle(next: ZoomView) {
    cancelFrame()
    requestedView.value = next
    renderedView.value = next
  }

  function renderFrame(time: number) {
    frame = undefined
    const { scale, x, y } = view.value
    const destination = constrainedTarget.value
    const scaleDelta = destination.scale - scale
    const bounds = geometry.value
    const halfExtent = bounds ? Math.max(bounds.fittedWidth, bounds.fittedHeight) / 2 : 1
    const remainingPixels = Math.max(
      Math.abs(scaleDelta) * halfExtent,
      Math.abs(destination.x - x),
      Math.abs(destination.y - y),
    )

    if (reducedMotion.value || remainingPixels <= SETTLE_DISTANCE_PX) {
      settle(destination)
      return
    }

    const elapsed = Math.max(0, time - previousFrameTime)
    const progress = -Math.expm1(-elapsed / responseMs)
    const interpolationTarget = bounds ? requestedView.value : destination
    previousFrameTime = time
    frame = requestAnimationFrame(renderFrame)
    renderedView.value = {
      scale: scale + scaleDelta * progress,
      x: x + (interpolationTarget.x - x) * progress,
      y: y + (interpolationTarget.y - y) * progress,
    }
  }

  function updateTarget(next: ZoomView, nextResponseMs: number) {
    requestedView.value = next
    responseMs = nextResponseMs
    if (reducedMotion.value) {
      settle(constrainedTarget.value)
      return
    }
    if (frame === undefined) {
      previousFrameTime = performance.now()
      frame = requestAnimationFrame(renderFrame)
    }
  }

  function adjust({ wheelPixels, anchor }: { wheelPixels: number, anchor: Point }) {
    const { scale: previousScale, x, y } = constrainedTarget.value
    const wheelFactor = Math.exp(-wheelPixels * ZOOM_PER_WHEEL_PIXEL)
    const adjustedScale = Math.min(MAX_SCALE, Math.max(1, previousScale * wheelFactor))
    const scale = wheelPixels > 0 && adjustedScale <= 1 + ORIGINAL_SCALE_EPSILON ? 1 : adjustedScale
    if (scale === previousScale)
      return
    const ratio = scale / previousScale
    updateTarget({
      scale,
      x: anchor.x + (x - anchor.x) * ratio,
      y: anchor.y + (y - anchor.y) * ratio,
    }, WHEEL_RESPONSE_MS)
  }

  function pan(delta: Point) {
    const { scale, x, y } = constrainedTarget.value
    if (scale <= 1)
      return
    const next = constrainView({ scale, x: x + delta.x, y: y + delta.y }, geometry.value)
    if (next.x !== x || next.y !== y)
      updateTarget(next, PAN_RESPONSE_MS)
  }

  function reset() {
    settle(DEFAULT_VIEW)
  }

  onScopeDispose(cancelFrame, true)

  return { view, isZoomed, adjust, pan, reset }
}
