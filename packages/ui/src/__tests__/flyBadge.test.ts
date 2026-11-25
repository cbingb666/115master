// @vitest-environment jsdom

import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { flyBadge, resolveDialogOrigin } from '../flyBadge'
import { setMotionPreference } from '../motion'

interface MockAnimation {
  element: HTMLElement
  keyframes: Keyframe[]
  options: KeyframeAnimationOptions | undefined
  playState: AnimationPlayState
  onfinish: ((this: Animation, ev: AnimationPlaybackEvent) => unknown) | null
  oncancel: ((this: Animation, ev: AnimationPlaybackEvent) => unknown) | null
  cancel: ReturnType<typeof vi.fn>
  finish: () => void
}

const animations: MockAnimation[] = []
let originalAnimate: typeof HTMLElement.prototype.animate | undefined
let originalShowPopover: typeof HTMLElement.prototype.showPopover | undefined
let originalHidePopover: typeof HTMLElement.prototype.hidePopover | undefined

function rect(left: number, top: number, width: number, height: number): DOMRect {
  return {
    left,
    top,
    width,
    height,
    right: left + width,
    bottom: top + height,
    x: left,
    y: top,
    toJSON: () => ({}),
  } as DOMRect
}

function mockRect(element: Element, value: DOMRect) {
  vi.spyOn(element, 'getBoundingClientRect').mockReturnValue(value)
}

function mountTargetButton(options: { withBadge?: boolean, withShell?: boolean, buttonRect?: DOMRect, badgeRect?: DOMRect } = {}) {
  const button = document.createElement('button')
  button.setAttribute('data-fly-target', '')
  mockRect(button, options.buttonRect ?? rect(1180, 620, 48, 48))

  let badge: HTMLSpanElement | undefined
  if (options.withBadge) {
    badge = document.createElement('span')
    badge.setAttribute('data-fly-badge-slot', '')
    badge.textContent = '2'
    mockRect(badge, options.badgeRect ?? rect(1212, 616, 20, 20))
    button.append(badge)
  }

  let shell: HTMLDivElement | undefined
  if (options.withShell) {
    shell = document.createElement('div')
    shell.setAttribute('data-fly-surface', '')
    mockRect(shell, rect(1172, 612, 64, 64))
    shell.append(button)
    document.body.append(shell)
  }
  else {
    document.body.append(button)
  }
  return { button, badge, shell }
}

beforeEach(() => {
  animations.length = 0
  setMotionPreference('standard')
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 })
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: 720 })

  originalAnimate = HTMLElement.prototype.animate
  originalShowPopover = HTMLElement.prototype.showPopover
  originalHidePopover = HTMLElement.prototype.hidePopover

  HTMLElement.prototype.animate = function (
    this: HTMLElement,
    keyframes: Keyframe[] | PropertyIndexedKeyframes | null,
    options?: number | KeyframeAnimationOptions,
  ) {
    const mock: MockAnimation = {
      element: this,
      keyframes: Array.isArray(keyframes) ? keyframes : [],
      options: typeof options === 'number' ? { duration: options } : options,
      playState: 'running',
      onfinish: null,
      oncancel: null,
      cancel: vi.fn(),
      finish() {
        if (mock.playState === 'finished' || mock.playState === 'idle')
          return
        mock.playState = 'finished'
        mock.onfinish?.call(mock as unknown as Animation, {} as AnimationPlaybackEvent)
      },
    }
    mock.cancel.mockImplementation(() => {
      if (mock.playState === 'idle')
        return
      mock.playState = 'idle'
      mock.oncancel?.call(mock as unknown as Animation, {} as AnimationPlaybackEvent)
    })
    animations.push(mock)
    return mock as unknown as Animation
  }
})

afterEach(() => {
  setMotionPreference('standard')
  document.body.replaceChildren()
  if (originalAnimate)
    HTMLElement.prototype.animate = originalAnimate
  else
    delete (HTMLElement.prototype as Partial<HTMLElement>).animate
  if (originalShowPopover)
    HTMLElement.prototype.showPopover = originalShowPopover
  else
    delete (HTMLElement.prototype as Partial<HTMLElement>).showPopover
  if (originalHidePopover)
    HTMLElement.prototype.hidePopover = originalHidePopover
  else
    delete (HTMLElement.prototype as Partial<HTMLElement>).hidePopover
  vi.restoreAllMocks()
})

function parseTranslate(frame: Keyframe | undefined) {
  const match = String(frame?.transform ?? '').match(/translate3d\(([-\d.]+)px,\s*([-\d.]+)px,\s*0\)/)
  expect(match).not.toBeNull()
  return { x: Number(match![1]), y: Number(match![2]) }
}

it('flies a parabolic badge from origin to the target badge and triggers landing feedback on arrival', () => {
  const { shell, badge } = mountTargetButton({ withBadge: true, withShell: true })
  const openPopovers = new Set<HTMLElement>()
  const showPopover = vi.fn(function (this: HTMLElement) {
    openPopovers.add(this)
  })
  const hidePopover = vi.fn(function (this: HTMLElement) {
    openPopovers.delete(this)
  })
  const nativeMatches = HTMLElement.prototype.matches
  vi.spyOn(HTMLElement.prototype, 'matches').mockImplementation(function (this: HTMLElement, selector: string) {
    if (selector === ':popover-open')
      return openPopovers.has(this)
    return nativeMatches.call(this, selector)
  })
  HTMLElement.prototype.showPopover = showPopover
  HTMLElement.prototype.hidePopover = hidePopover

  flyBadge({
    origin: { x: 640, y: 420 },
    target: '[data-fly-target]',
    surface: '[data-fly-surface]',
    badge: '[data-fly-badge-slot]',
    count: 3,
  })

  const flyer = document.querySelector<HTMLElement>('[data-ui-fly-badge]')
  expect(flyer).not.toBeNull()
  expect(flyer?.textContent).toBe('+3')
  expect(flyer?.getAttribute('popover')).toBe('manual')
  expect(flyer?.classList.contains('badge-primary')).toBe(true)
  expect(showPopover).toHaveBeenCalledOnce()

  expect(animations).toHaveLength(1)
  const flight = animations[0]!
  expect(flight.element).toBe(flyer)
  expect(flight.keyframes.length).toBeGreaterThan(2)

  const start = parseTranslate(flight.keyframes[0])
  const mid = parseTranslate(flight.keyframes[Math.floor(flight.keyframes.length / 2)])
  const end = parseTranslate(flight.keyframes[flight.keyframes.length - 1])
  expect(start).toEqual({ x: 640, y: 420 })
  expect(end).toEqual({ x: 1222, y: 626 })
  const straightMidY = (start.y + end.y) / 2
  expect(mid.y).toBeLessThan(straightMidY)

  flight.finish()
  expect(hidePopover).toHaveBeenCalledOnce()
  expect(document.querySelector('[data-ui-fly-badge]')).toBeNull()
  expect(animations).toHaveLength(3)
  expect(animations[1]?.element).toBe(shell)
  expect(animations[2]?.element).toBe(badge)
})

it('aims at the top-right badge corner when no badge is rendered yet and caps large counts at 99+', () => {
  mountTargetButton({ withBadge: false, buttonRect: rect(1180, 620, 48, 48) })

  flyBadge({
    origin: { x: 500, y: 360 },
    target: '[data-fly-target]',
    badge: '[data-fly-badge-slot]',
    count: 150,
  })

  const flyer = document.querySelector<HTMLElement>('[data-ui-fly-badge]')
  expect(flyer?.textContent).toBe('99+')
  const end = parseTranslate(animations[0]?.keyframes[animations[0].keyframes.length - 1])
  expect(end).toEqual({ x: 1222, y: 626 })
})

it('skips animation when reduced motion is enabled and cancels mid-flight when toggled to reduce', () => {
  mountTargetButton({ withBadge: true })
  setMotionPreference('reduce')

  flyBadge({ origin: { x: 500, y: 360 }, target: '[data-fly-target]', count: 1 })
  expect(document.querySelector('[data-ui-fly-badge]')).toBeNull()
  expect(animations).toHaveLength(0)

  setMotionPreference('standard')
  flyBadge({ origin: { x: 500, y: 360 }, target: '[data-fly-target]', count: 2 })
  expect(animations).toHaveLength(1)
  expect(document.querySelector('[data-ui-fly-badge]')).not.toBeNull()

  setMotionPreference('reduce')
  expect(animations[0]?.cancel).toHaveBeenCalledOnce()
  expect(document.querySelector('[data-ui-fly-badge]')).toBeNull()
  expect(animations).toHaveLength(1)
})

it('skips animation when the target button is hidden or off-screen', () => {
  const wrapper = document.createElement('div')
  wrapper.style.display = 'none'
  const hiddenButton = document.createElement('button')
  hiddenButton.setAttribute('data-fly-target', '')
  mockRect(hiddenButton, rect(1180, 620, 48, 48))
  wrapper.append(hiddenButton)
  document.body.append(wrapper)

  flyBadge({ origin: { x: 500, y: 360 }, target: '[data-fly-target]', count: 1 })
  expect(animations).toHaveLength(0)

  wrapper.style.display = ''
  mockRect(hiddenButton, rect(1180, -100, 48, 48))
  flyBadge({ origin: { x: 500, y: 360 }, target: '[data-fly-target]', count: 1 })
  expect(animations).toHaveLength(0)
})

it('resolves dialog origin from explicit confirm marker, action fallback, dialog panel, and topmost stacked dialog', () => {
  const baseDialog = document.createElement('dialog')
  baseDialog.setAttribute('open', '')
  const basePanel = document.createElement('div')
  basePanel.setAttribute('data-ui-dialog-panel', '')
  mockRect(basePanel, rect(100, 100, 400, 300))
  baseDialog.append(basePanel)
  document.body.append(baseDialog)

  const dialog = document.createElement('dialog')
  dialog.setAttribute('open', '')
  const panel = document.createElement('div')
  panel.setAttribute('data-ui-dialog-panel', '')
  mockRect(panel, rect(340, 160, 600, 400))

  const content = document.createElement('div')
  const footer = document.createElement('footer')
  footer.className = 'ui-dialog__actions'
  const cancelBtn = document.createElement('button')
  const confirmBtn = document.createElement('button')
  confirmBtn.setAttribute('data-ui-dialog-confirm', '')
  mockRect(confirmBtn, rect(820, 500, 100, 40))
  footer.append(cancelBtn, confirmBtn)
  panel.append(content, footer)
  dialog.append(panel)
  document.body.append(dialog)

  expect(resolveDialogOrigin(content)).toEqual({ x: 870, y: 520 })
  expect(resolveDialogOrigin(document.createComment('fragment'))).toEqual({ x: 870, y: 520 })

  confirmBtn.removeAttribute('data-ui-dialog-confirm')
  expect(resolveDialogOrigin(content)).toEqual({ x: 870, y: 520 })

  mockRect(confirmBtn, rect(0, 0, 0, 0))
  expect(resolveDialogOrigin(content)).toEqual({ x: 640, y: 360 })
})

it('supports direct HTMLElement target, surface, and badge references', () => {
  const { button, shell, badge } = mountTargetButton({ withBadge: true, withShell: true })

  flyBadge({
    origin: { x: 400, y: 300 },
    target: button,
    surface: shell,
    badge,
    count: 1,
  })

  expect(animations).toHaveLength(1)
  const end = parseTranslate(animations[0]?.keyframes[animations[0].keyframes.length - 1])
  expect(end).toEqual({ x: 1222, y: 626 })

  animations[0]!.finish()
  expect(animations).toHaveLength(3)
  expect(animations[1]?.element).toBe(shell)
  expect(animations[2]?.element).toBe(badge)
})

it('renders custom label and color class on the flying badge', () => {
  const { button } = mountTargetButton()

  flyBadge({
    origin: { x: 400, y: 300 },
    target: button,
    label: 'NEW',
    count: 5,
    color: 'success',
  })

  const flyer = document.querySelector<HTMLElement>('[data-ui-fly-badge]')
  expect(flyer?.textContent).toBe('NEW')
  expect(flyer?.classList.contains('badge-success')).toBe(true)
  expect(flyer?.classList.contains('badge-primary')).toBe(false)
})

it('plays landing feedback immediately without spawning a flyer when distance is under 8px', () => {
  const { button, shell, badge } = mountTargetButton({ withBadge: true, withShell: true })

  flyBadge({
    origin: { x: 1220, y: 625 },
    target: button,
    surface: shell,
    badge,
    count: 1,
  })

  expect(document.querySelector('[data-ui-fly-badge]')).toBeNull()
  expect(animations).toHaveLength(2)
  expect(animations[0]?.element).toBe(shell)
  expect(animations[1]?.element).toBe(badge)

  setMotionPreference('reduce')
  expect(animations[0]?.cancel).toHaveBeenCalledOnce()
  expect(animations[1]?.cancel).toHaveBeenCalledOnce()
})
