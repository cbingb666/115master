type WheelInput = Pick<WheelEvent, 'deltaMode' | 'deltaX' | 'deltaY' | 'ctrlKey' | 'shiftKey' | 'timeStamp'>
type WheelAxis = 'x' | 'y'

interface WheelDelta {
  x: number
  y: number
}

interface WheelDirection extends WheelDelta {
  axis: WheelAxis
}

interface WheelGesture {
  last: number
  axis?: WheelAxis
  pending?: WheelDirection
  horizontal: number
  navigated?: -1 | 1
}

type WheelAction
  = | { kind: 'consume' }
    | { kind: 'zoom', factor: number }
    | { kind: 'pan', x: number, y: number }
    | { kind: 'navigate', direction: -1 | 0 | 1 }

const gestureGap = 180
const minimumAxisDistance = 4
const axisConfirmationDistance = 14
const navigationDistance = 60
const zoomPerPixel = Math.log(1.5) / 120
const consumedWheel: WheelAction = { kind: 'consume' }
const pendingNavigation: WheelAction = { kind: 'navigate', direction: 0 }

export function normalizeWheel(event: WheelInput, area: { width: number, height: number }): WheelDelta {
  const { deltaMode, deltaX, deltaY } = event
  const line = deltaMode === 1 ? 16 : 1
  const page = deltaMode === 2
  const x = deltaX * (page ? area.width : line)
  const y = deltaY * (page ? area.height : line)
  if (event.shiftKey && !event.ctrlKey && !x)
    return { x: deltaY * (page ? area.width : line), y: 0 }
  return { x, y }
}

function dominantAxis({ x, y }: WheelDelta): WheelAxis | undefined {
  const horizontal = Math.abs(x)
  const vertical = Math.abs(y)
  if (horizontal > vertical * 1.3)
    return 'x'
  if (vertical > horizontal * 1.3)
    return 'y'
}

function zoomWheel(delta: number): WheelAction {
  return { kind: 'zoom', factor: Math.exp(-delta * zoomPerPixel) }
}

function navigateWheel(gesture: WheelGesture, delta: number): WheelAction {
  gesture.horizontal += delta
  if (Math.abs(gesture.horizontal) < navigationDistance)
    return gesture.navigated ? consumedWheel : pendingNavigation
  gesture.navigated = gesture.horizontal > 0 ? 1 : -1
  gesture.horizontal = 0
  return { kind: 'navigate', direction: gesture.navigated }
}

export function createLightboxWheel() {
  let gesture: WheelGesture | undefined

  return (event: WheelInput, view: { width: number, height: number, zoomed: boolean }): WheelAction | undefined => {
    let delta = normalizeWheel(event, view)
    if (event.ctrlKey)
      return delta.y ? zoomWheel(delta.y) : undefined
    if (!delta.x && !delta.y)
      return

    if (!gesture || event.timeStamp - gesture.last >= gestureGap)
      gesture = { last: event.timeStamp, horizontal: 0 }
    gesture.last = event.timeStamp
    const axis = dominantAxis(delta)
    if (gesture.navigated) {
      const reverseDistance = -delta.x * gesture.navigated
      if (view.zoomed || axis !== 'x' || reverseDistance <= 0) {
        gesture.horizontal = 0
        return consumedWheel
      }
      return navigateWheel(gesture, delta.x)
    }
    if (!view.zoomed && gesture.axis === 'x') {
      gesture.pending = undefined
      return navigateWheel(gesture, delta.x)
    }
    if (axis && axis !== gesture.axis) {
      const prior = gesture.pending?.axis === axis ? gesture.pending : undefined
      const pending = { axis, x: (prior?.x ?? 0) + delta.x, y: (prior?.y ?? 0) + delta.y }
      const distance = view.zoomed && !gesture.axis ? minimumAxisDistance : axisConfirmationDistance
      if (Math.abs(pending[axis]) < distance) {
        gesture.pending = pending
        return axis === 'x' ? consumedWheel : undefined
      }
      gesture.axis = axis
      gesture.horizontal = 0
      delta = pending
    }
    gesture.pending = undefined

    if (gesture.axis === 'y')
      return delta.y ? zoomWheel(delta.y) : undefined
    if (gesture.axis !== 'x')
      return
    if (view.zoomed)
      return { kind: 'pan', x: delta.x, y: delta.y }

    return navigateWheel(gesture, delta.x)
  }
}
