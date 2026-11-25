import { useReducedMotion } from '@115master/ui'
import { watch } from 'vue'

export interface FlyPoint {
  x: number
  y: number
}

export interface FlyToOfflineTaskBadgeOptions {
  origin?: FlyPoint | HTMLElement | null
  count?: number
  target?: HTMLElement | null
}

const OFFLINE_TASK_BUTTON_SELECTOR = '[data-offline-task-button]'
const OFFLINE_TASK_SHELL_SELECTOR = '[data-offline-task-shell]'
const TASK_BADGE_SELECTOR = '[data-task-badge]'
const FLIGHT_STEPS = 16
const MIN_FLIGHT_DISTANCE = 8
const DEFAULT_BADGE_INSET = 6

function isFinitePoint(value: unknown): value is FlyPoint {
  return typeof value === 'object'
    && value !== null
    && 'x' in value
    && 'y' in value
    && typeof value.x === 'number'
    && typeof value.y === 'number'
    && Number.isFinite(value.x)
    && Number.isFinite(value.y)
}

function centerOf(element: Element | null | undefined): FlyPoint | undefined {
  if (!element || !element.isConnected)
    return undefined
  const rect = element.getBoundingClientRect()
  if (rect.width <= 0 || rect.height <= 0)
    return undefined
  return {
    x: rect.left + rect.width / 2,
    y: rect.top + rect.height / 2,
  }
}

function isElementVisible(element: HTMLElement): boolean {
  if (!element.isConnected)
    return false
  const rect = element.getBoundingClientRect()
  if (rect.width <= 0 || rect.height <= 0)
    return false
  const viewportWidth = typeof window !== 'undefined' ? window.innerWidth : 0
  const viewportHeight = typeof window !== 'undefined' ? window.innerHeight : 0
  if (viewportWidth > 0 && viewportHeight > 0) {
    if (rect.bottom <= 0 || rect.top >= viewportHeight || rect.right <= 0 || rect.left >= viewportWidth)
      return false
  }
  let current: HTMLElement | null = element
  while (current) {
    const style = getComputedStyle(current)
    if (style.display === 'none' || style.visibility === 'hidden' || Number.parseFloat(style.opacity) === 0)
      return false
    current = current.parentElement
  }
  return true
}

function findVisibleTarget(explicit?: HTMLElement | null): HTMLElement | undefined {
  if (explicit)
    return isElementVisible(explicit) ? explicit : undefined
  if (typeof document === 'undefined')
    return undefined
  for (const candidate of document.querySelectorAll<HTMLElement>(OFFLINE_TASK_BUTTON_SELECTOR)) {
    if (isElementVisible(candidate))
      return candidate
  }
  return undefined
}

function resolveTargetPoint(button: HTMLElement): FlyPoint {
  const badge = button.querySelector<HTMLElement>(TASK_BADGE_SELECTOR)
  const badgeCenter = centerOf(badge)
  if (badgeCenter)
    return badgeCenter
  const rect = button.getBoundingClientRect()
  return {
    x: rect.right - DEFAULT_BADGE_INSET,
    y: rect.top + DEFAULT_BADGE_INSET,
  }
}

function resolveOriginPoint(origin?: FlyPoint | HTMLElement | null): FlyPoint {
  if (isFinitePoint(origin))
    return origin
  const elementCenter = origin instanceof Element ? centerOf(origin) : undefined
  if (elementCenter)
    return elementCenter
  const width = typeof window !== 'undefined' ? window.innerWidth : 0
  const height = typeof window !== 'undefined' ? window.innerHeight : 0
  return {
    x: width / 2,
    y: height / 2,
  }
}

function formatBadgeText(count?: number): string {
  const normalized = typeof count === 'number' && Number.isFinite(count) ? Math.max(1, Math.floor(count)) : 1
  return normalized > 99 ? '99+' : `+${normalized}`
}

function readEasing(token: string, fallback: string): string {
  if (typeof document === 'undefined')
    return fallback
  return getComputedStyle(document.documentElement).getPropertyValue(token).trim() || fallback
}

function createFlightKeyframes(origin: FlyPoint, target: FlyPoint): Keyframe[] {
  const dx = target.x - origin.x
  const dy = target.y - origin.y
  const distance = Math.hypot(dx, dy)
  const lift = Math.min(180, Math.max(56, distance * 0.26))
  const controlX = origin.x + dx * 0.44
  const controlY = Math.max(24, Math.min(origin.y, target.y) - lift)

  const frames: Keyframe[] = []
  for (let step = 0; step <= FLIGHT_STEPS; step++) {
    const t = step / FLIGHT_STEPS
    const inv = 1 - t
    const x = inv * inv * origin.x + 2 * inv * t * controlX + t * t * target.x
    const y = inv * inv * origin.y + 2 * inv * t * controlY + t * t * target.y
    const scale = t < 0.35
      ? 0.78 + (1.18 - 0.78) * (t / 0.35)
      : 1.18 - (1.18 - 0.88) * ((t - 0.35) / 0.65)
    const opacity = t < 0.1
      ? 0.85 + 0.15 * (t / 0.1)
      : t > 0.88
        ? 1 - 0.12 * ((t - 0.88) / 0.12)
        : 1

    frames.push({
      transform: `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) translate(-50%, -50%) scale(${scale.toFixed(3)})`,
      opacity: Number(opacity.toFixed(3)),
    })
  }
  return frames
}

function playLandingFeedback(target: HTMLElement, reducedMotion: ReturnType<typeof useReducedMotion>): void {
  if (reducedMotion.value || !isElementVisible(target))
    return

  const surface = target.closest<HTMLElement>(OFFLINE_TASK_SHELL_SELECTOR) ?? target
  if (typeof surface.animate !== 'function')
    return

  const easing = readEasing('--ui-ease-snap', 'ease-out')
  const animations: Animation[] = []
  const surfaceAnimation = surface.animate([
    { transform: 'scale(1)' },
    { transform: 'scale(0.92)', offset: 0.3 },
    { transform: 'scale(1.07)', offset: 0.7 },
    { transform: 'scale(1)' },
  ], { duration: 280, easing })
  animations.push(surfaceAnimation)

  const badge = target.querySelector<HTMLElement>(TASK_BADGE_SELECTOR)
  if (badge && typeof badge.animate === 'function') {
    animations.push(badge.animate([
      { transform: 'scale(1)' },
      { transform: 'scale(1.32)', offset: 0.45 },
      { transform: 'scale(0.94)', offset: 0.78 },
      { transform: 'scale(1)' },
    ], { duration: 300, easing }))
  }

  let remaining = animations.length
  const stopMotion = watch(reducedMotion, (reduced) => {
    if (!reduced)
      return
    animations.forEach((animation) => {
      if (animation.playState !== 'idle')
        animation.cancel()
    })
  }, { flush: 'sync' })

  const settle = () => {
    remaining -= 1
    if (remaining <= 0)
      stopMotion()
  }

  animations.forEach((animation) => {
    animation.onfinish = settle
    animation.oncancel = settle
  })
}

function showInTopLayer(element: HTMLElement): boolean {
  if (typeof element.showPopover !== 'function')
    return false
  try {
    element.setAttribute('popover', 'manual')
    element.showPopover()
    return true
  }
  catch {
    element.removeAttribute('popover')
    return false
  }
}

function hideFromTopLayer(element: HTMLElement): void {
  if (typeof element.hidePopover !== 'function')
    return
  try {
    if (element.matches(':popover-open'))
      element.hidePopover()
  }
  catch {
    // Ignore environments where popover pseudo-classes or hidePopover throw during teardown.
  }
}

/** 捕获离线下载弹窗的起点位置（优先取确认按钮，其次取弹窗面板中心）。 */
export function resolveOfflineDialogOrigin(content?: Element | null): FlyPoint | undefined {
  if (typeof document === 'undefined')
    return undefined
  const dialog = content?.closest('dialog') ?? document.querySelector<HTMLDialogElement>('dialog[open]')
  if (!dialog)
    return centerOf(content)
  return centerOf(dialog.querySelector('.ui-dialog__actions > button:last-of-type'))
    ?? centerOf(dialog.querySelector('[data-ui-dialog-panel]'))
    ?? centerOf(content)
}

/** 播放离线任务提交后飞向悬浮离线任务角标的抛物线动画。 */
export function flyToOfflineTaskBadge(options: FlyToOfflineTaskBadgeOptions = {}): void {
  if (typeof document === 'undefined' || typeof HTMLElement === 'undefined')
    return
  const reducedMotion = useReducedMotion()
  if (reducedMotion.value)
    return

  const target = findVisibleTarget(options.target)
  if (!target)
    return

  const origin = resolveOriginPoint(options.origin)
  const destination = resolveTargetPoint(target)
  const distance = Math.hypot(destination.x - origin.x, destination.y - origin.y)
  if (distance < MIN_FLIGHT_DISTANCE) {
    playLandingFeedback(target, reducedMotion)
    return
  }

  const badge = document.createElement('span')
  badge.setAttribute('aria-hidden', 'true')
  badge.setAttribute('data-offline-fly-badge', '')
  badge.className = 'badge badge-sm badge-primary ui-z-dnd pointer-events-none fixed inset-auto top-0 left-0 m-0 min-w-5 overflow-visible border-0 px-1.5 font-semibold tabular-nums shadow-md will-change-transform'
  badge.textContent = formatBadgeText(options.count)

  if (typeof badge.animate !== 'function')
    return

  document.body.append(badge)
  const inTopLayer = showInTopLayer(badge)
  const duration = Math.round(Math.min(680, Math.max(440, 360 + distance * 0.32)))
  const easing = readEasing('--ui-ease-move', 'ease-in-out')

  let cleaned = false
  let cancelled = false
  let stopMotion = () => {}

  const cleanup = () => {
    if (cleaned)
      return
    cleaned = true
    stopMotion()
    if (inTopLayer)
      hideFromTopLayer(badge)
    badge.remove()
  }

  let animation: Animation
  try {
    animation = badge.animate(createFlightKeyframes(origin, destination), {
      duration,
      easing,
      fill: 'forwards',
    })
  }
  catch {
    cleanup()
    return
  }

  stopMotion = watch(reducedMotion, (reduced) => {
    if (!reduced)
      return
    cancelled = true
    if (animation.playState !== 'idle')
      animation.cancel()
    else
      cleanup()
  }, { flush: 'sync' })

  animation.onfinish = () => {
    cleanup()
    if (!cancelled)
      playLandingFeedback(target, reducedMotion)
  }
  animation.oncancel = () => {
    cancelled = true
    cleanup()
  }
}
