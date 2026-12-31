import type { FrameDocumentContext } from './origin'
import type { ActivePanel, MagnetCandidate, PanelHooks } from './panel'
import type { MagnetSettings, MagnetSettingsReadResult } from './settings'
import { GM_registerMenuCommand, GM_unregisterMenuCommand } from '$'
import { anchorLink, candidates } from './candidate'
import { closeActiveMagnetDialog, hasActiveMagnetDialog } from './dialogState'
import { unmountMagnetToast } from './feedback'
import { getNatives, isTrustedEvent } from './natives'
import { frameAncestorHostnames, readFrameDocumentContext } from './origin'
import { displayMagnetPanel } from './panel'
import {
  addExcludedHost,
  failClosedMagnetSettings,
  findMatchingExcludedRules,
  matchesExcludedHost,
  normalizeHostname,
  readMagnetSettingsResult,
  removeRulesMatchingHost,
  subscribeMagnetSettings,
  updateMagnetSettingsResult,
} from './settings'

const EXCLUDE_SELECTOR = 'input,textarea,button,select,option,pre,code,kbd,samp,script,style,[role="textbox"],[contenteditable]'
const MAX_CONSECUTIVE_FAULTS = 3
const WINDOW_SCAN_RADIUS = 4096
const PROTOCOL_HREF = /^(?:magnet|ed2k):/i
const HREF_TRIM = /^[\t\n\f\r ]+|[\t\n\f\r ]+$/g

function detectTopFrame(): boolean {
  if (typeof window === 'undefined')
    return true
  try {
    return window === window.top
  }
  catch {
    return false
  }
}

function isProtocolAnchorEvent(event: Event): boolean {
  for (const item of event.composedPath()) {
    if (!(item instanceof Element) || !item.matches('a[href]'))
      continue
    const href = (item.getAttribute('href') ?? '').replace(HREF_TRIM, '')
    return PROTOCOL_HREF.test(href)
  }
  return false
}

interface PointerDownState {
  x: number
  y: number
  pointerType: string
  button: number
  modified: boolean
  ts: number
}

export interface MagnetRuntimeOptions {
  hostname?: string
  displayPanel?: (hit: MagnetCandidate, event: MouseEvent, hooks: PanelHooks) => ActivePanel | undefined
  maxFaults?: number
  onTrip?: (error?: unknown) => void
  /** 是否顶层窗口；第三方子帧仅捕获点击，不注册脚本菜单。 */
  isTopFrame?: boolean
  /** 子帧上下文；传入函数时每次状态检查都会重新读取，避免文档导航后沿用旧上下文。 */
  frameContext?: FrameDocumentContext | (() => FrameDocumentContext)
}

function isModified(e: MouseEvent | KeyboardEvent): boolean {
  return e.ctrlKey || e.altKey || e.metaKey || e.shiftKey
}

function isMousePointerDown(down: PointerDownState, up: MouseEvent): boolean {
  const upType = up instanceof PointerEvent ? up.pointerType : 'mouse'
  return down.pointerType === 'mouse'
    && down.button === 0
    && !down.modified
    && upType === 'mouse'
    && up.button === 0
    && Math.hypot(up.clientX - down.x, up.clientY - down.y) <= 6
}

function isKeyboardActivation(e: MouseEvent, down: PointerDownState | undefined): boolean {
  if (e.detail === 0)
    return true
  if (down)
    return false
  const pointerType = (e as MouseEvent & { pointerType?: string }).pointerType
  const pointerId = (e as MouseEvent & { pointerId?: number }).pointerId
  return (pointerType === undefined || pointerType === '')
    && (pointerId === undefined || pointerId === -1)
    && e.clientX === 0
    && e.clientY === 0
    && e.buttons === 0
}

export function identifyCandidate(event: MouseEvent, detectBareHash: boolean): MagnetCandidate | undefined {
  const path = event.composedPath().filter((item): item is Element => item instanceof Element)
  const el = path[0]
  if (!el || path.some(item => item.matches(EXCLUDE_SELECTOR)) || document.designMode === 'on')
    return undefined

  const link = path.find(item => item.matches('a'))
  if (link) {
    const raw = anchorLink(link.getAttribute('href') ?? '')
    return raw ? { raw, inferred: false, node: link } : undefined
  }

  if (event.detail === 0)
    return undefined

  const { clientX: x, clientY: y } = event
  const caret = document.caretPositionFromPoint?.(x, y)
  const caretRange = caret ? undefined : document.caretRangeFromPoint?.(x, y)
  const node = caret?.offsetNode ?? caretRange?.startContainer
  const offset = caret?.offset ?? caretRange?.startOffset

  if (!(node instanceof Text) || !el.contains(node) || node.parentElement?.closest(`a,${EXCLUDE_SELECTOR}`))
    return undefined

  const range = new Range()
  for (const { raw, inferred, start, end } of candidates(node.data, {
    detectBareHash,
    offset,
    windowRadius: WINDOW_SCAN_RADIUS,
  })) {
    range.setStart(node, start)
    range.setEnd(node, end)
    if (Array.from(range.getClientRects()).some(r => x >= r.left && x < r.right && y >= r.top && y < r.bottom))
      return { node, raw, inferred }
  }
  return undefined
}

export class MagnetRuntime {
  private readonly hostname: string
  private readonly renderPanel: (hit: MagnetCandidate, event: MouseEvent, hooks: PanelHooks) => ActivePanel | undefined
  private readonly maxFaults: number
  private readonly onTrip?: (error?: unknown) => void
  private readonly isTopFrame: boolean
  private readonly frameContext?: FrameDocumentContext | (() => FrameDocumentContext)

  private settings: MagnetSettings
  private settingsAvailable = false
  private rootController: AbortController | undefined
  private activePanel: ActivePanel | undefined
  private pointerDown: PointerDownState | undefined
  private readonly handledClicks = new WeakSet<Event>()
  private menuCommandIds: Array<string | number> = []
  private unsubscribeSettings: (() => void) | undefined
  private consecutiveFaults = 0
  private tripped = false
  private destroyed = false

  constructor(options: MagnetRuntimeOptions = {}) {
    this.hostname = normalizeHostname(options.hostname ?? location.hostname)
    this.renderPanel = options.displayPanel ?? displayMagnetPanel
    this.maxFaults = options.maxFaults ?? MAX_CONSECUTIVE_FAULTS
    this.onTrip = options.onTrip
    this.isTopFrame = options.isTopFrame ?? detectTopFrame()
    this.frameContext = options.frameContext
    const read = readMagnetSettingsResult()
    this.settings = read.settings
    this.settingsAvailable = read.ok
  }

  get isMounted(): boolean {
    return Boolean(this.rootController && !this.rootController.signal.aborted)
  }

  get isTripped(): boolean {
    return this.tripped
  }

  start(): void {
    if (this.destroyed)
      return
    try {
      this.unsubscribeSettings?.()
      this.unsubscribeSettings = undefined
      const read = readMagnetSettingsResult()
      this.settings = read.settings
      this.settingsAvailable = read.ok
      this.unsubscribeSettings = subscribeMagnetSettings((next) => {
        this.applySettings(next)
      })
      this.syncState()
    }
    catch (error) {
      this.trip(error)
    }
  }

  /** 完全卸载监听器、浮层、弹窗与 Toast（保留菜单与配置订阅供用户恢复或热切换）。 */
  teardown(): void {
    this.pointerDown = undefined
    if (this.rootController) {
      this.rootController.abort()
      this.rootController = undefined
    }
    this.closePanel()
    closeActiveMagnetDialog()
    unmountMagnetToast()
  }

  /** 彻底销毁实例（包含菜单与配置监听），用于测试清理或彻底停止。 */
  destroy(): void {
    this.destroyed = true
    this.teardown()
    this.unregisterMenu()
    this.unsubscribeSettings?.()
    this.unsubscribeSettings = undefined
  }

  private closePanel(): void {
    try {
      this.activePanel?.close()
    }
    catch {}
    this.activePanel = undefined
  }

  private shouldBeActive(): boolean {
    if (this.destroyed || this.tripped || !this.settingsAvailable)
      return false
    if (!this.settings.enabled)
      return false
    const ancestorHostnames = this.currentAncestorHostnames()
    if (!ancestorHostnames)
      return false
    if ([this.hostname, ...ancestorHostnames].some(host => matchesExcludedHost(host, this.settings.excludedHosts)))
      return false
    return true
  }

  private currentAncestorHostnames(): readonly string[] | null {
    try {
      const source = this.frameContext
      const ctx = typeof source === 'function' ? source() : source ?? readFrameDocumentContext()
      return frameAncestorHostnames(ctx)
    }
    catch {
      return null
    }
  }

  private setSettingsUnavailable(settings: MagnetSettings = failClosedMagnetSettings()): void {
    this.settings = settings
    this.settingsAvailable = false
    this.syncState()
  }

  private applySettings(next: MagnetSettings | null): void {
    if (!next) {
      this.setSettingsUnavailable()
      return
    }
    this.settings = next
    this.settingsAvailable = true
    this.syncState()
  }

  private applySettingsResult(result: MagnetSettingsReadResult): void {
    if (!result.ok) {
      this.setSettingsUnavailable(result.settings)
      return
    }
    this.applySettings(result.settings)
  }

  private syncState(): void {
    if (this.shouldBeActive()) {
      if (!this.isMounted)
        this.mountListeners()
    }
    else {
      this.teardown()
    }
    this.registerMenu()
  }

  private mountListeners(): void {
    try {
      const natives = getNatives()
      const controller = new natives.AbortController()
      const { signal } = controller
      this.rootController = controller

      const onPointerDown = (event: Event) => {
        try {
          const e = event as PointerEvent
          if (!isTrustedEvent(e))
            return
          this.pointerDown = {
            x: e.clientX,
            y: e.clientY,
            pointerType: e.pointerType,
            button: e.button,
            modified: isModified(e),
            ts: Date.now(),
          }
          if (this.activePanel && !hasActiveMagnetDialog() && e.target !== this.activePanel.host && e.pointerType === 'mouse' && e.button === 0
            && !this.activePanel.repeating?.(e)) {
            this.closePanel()
          }
        }
        catch (error) {
          this.recordFault(error, false)
        }
      }

      const onPointerMove = (event: Event) => {
        try {
          const e = event as PointerEvent
          if (this.pointerDown && isTrustedEvent(e) && Math.hypot(this.pointerDown.x - e.clientX, this.pointerDown.y - e.clientY) > 6)
            this.pointerDown = undefined
        }
        catch (error) {
          this.recordFault(error, false)
        }
      }

      const clearPointerDown = () => {
        this.pointerDown = undefined
      }

      const handleClick = (event: Event, stopMode: 'none' | 'propagation' | 'immediate' = 'none') => {
        if (this.handledClicks.has(event))
          return
        this.handledClicks.add(event)
        const down = this.pointerDown
        this.pointerDown = undefined
        try {
          const e = event as MouseEvent
          const touchCap = (e as MouseEvent & { sourceCapabilities?: { firesTouchEvents?: boolean } }).sourceCapabilities
          if (hasActiveMagnetDialog() || !isTrustedEvent(e) || e.target === this.activePanel?.host || !e.cancelable || e.defaultPrevented || e.button !== 0 || isModified(e))
            return
          if ((e instanceof PointerEvent && e.pointerType === 'touch') || touchCap?.firesTouchEvents)
            return
          if (!getSelection()?.isCollapsed)
            return
          const keyboard = isKeyboardActivation(e, down)
          if (e.detail && !keyboard && (!down || !isMousePointerDown(down, e)))
            return

          const hit = identifyCandidate(e, this.settings.detectBareHash)
          if (!hit)
            return

          // 事务化点击拦截：必须先成功渲染并挂载可用的浮层，再调用 preventDefault / stopPropagation
          if (this.activePanel?.repeating?.(e, hit)) {
            if (hit.node instanceof Element) {
              e.preventDefault()
              if (stopMode !== 'none')
                e.stopImmediatePropagation()
            }
            return
          }
          this.closePanel()
          const panel = this.renderPanel(hit, e, {
            onFault: (err, fatal) => this.recordFault(err, fatal),
            keyboard,
          })
          if (!panel || !panel.host.isConnected) {
            panel?.close()
            return
          }
          this.activePanel = panel
          this.consecutiveFaults = 0

          if (hit.node instanceof Element) {
            e.preventDefault()
            if (stopMode === 'immediate')
              e.stopImmediatePropagation()
            else if (stopMode === 'propagation')
              e.stopPropagation()
          }
        }
        catch (error) {
          // 绝不阻止原生点击！让浏览器按默认行为继续处理原链接
          this.closePanel()
          this.recordFault(error, false)
        }
      }

      natives.windowAddEventListener('pointerdown', onPointerDown, { capture: true, signal })
      natives.windowAddEventListener('pointermove', onPointerMove, { capture: true, signal })
      natives.windowAddEventListener('pointercancel', clearPointerDown, { capture: true, signal })
      natives.windowAddEventListener('blur', clearPointerDown, { signal })

      // 早期捕获仅用于需要抢占的第三方子帧；顶层页面沿用原有冒泡阶段路径，保留站点自定义 click 处理器。
      // 仅在浮层成功挂载且可用后才 preventDefault / 阻断传播，渲染失败或视口过小仍放行原生点击。
      natives.documentAddEventListener('click', (e: Event) => {
        if (e.target instanceof Element && e.target.closest(':is(#magnet-table, #magnet-links) a[href]')) {
          handleClick(e, 'propagation')
          return
        }
        if (!this.isTopFrame && isProtocolAnchorEvent(e))
          handleClick(e, 'immediate')
      }, { capture: true, signal })

      natives.windowAddEventListener('click', (e: Event) => {
        handleClick(e, 'none')
      }, { signal })
    }
    catch (error) {
      this.trip(error)
    }
  }

  private recordFault(error: unknown, fatal: boolean): void {
    if (this.tripped || this.destroyed)
      return
    this.consecutiveFaults++
    if (fatal || this.consecutiveFaults >= this.maxFaults)
      this.trip(error)
  }

  private trip(error: unknown): void {
    if (this.tripped)
      return
    this.tripped = true
    this.teardown()
    this.registerMenu()
    console.warn('[115Master] 站外磁力检测在当前页面遇到异常，已自动暂停以保障页面正常使用')
    this.onTrip?.(error)
  }

  private unregisterMenu(): void {
    const ids = this.menuCommandIds
    this.menuCommandIds = []
    if (typeof GM_unregisterMenuCommand !== 'function')
      return
    for (const id of ids) {
      try {
        GM_unregisterMenuCommand(id)
      }
      catch {}
    }
  }

  private registerMenu(): void {
    if (!this.isTopFrame || !this.settingsAvailable || this.destroyed || typeof GM_registerMenuCommand !== 'function') {
      this.unregisterMenu()
      return
    }

    this.unregisterMenu()
    const host = this.hostname
    const commands: Array<{ caption: string, onClick: () => void }> = []

    if (!this.settings.enabled) {
      commands.push({
        caption: '全局开启站外磁力检测',
        onClick: () => {
          this.tripped = false
          this.consecutiveFaults = 0
          const result = updateMagnetSettingsResult(cur => ({ ...cur, enabled: true }))
          this.applySettingsResult(result)
        },
      })
    }
    else {
      commands.push({
        caption: '全局停用站外磁力检测',
        onClick: () => {
          const result = updateMagnetSettingsResult(cur => ({ ...cur, enabled: false }))
          this.applySettingsResult(result)
        },
      })

      const matchedRules = findMatchingExcludedRules(host, this.settings.excludedHosts)
      if (matchedRules.length > 0) {
        commands.push({
          caption: `恢复磁力检测（${matchedRules.join('、')}）`,
          onClick: () => {
            this.tripped = false
            this.consecutiveFaults = 0
            this.applySettingsResult(removeRulesMatchingHost(host))
          },
        })
      }
      else if (this.tripped) {
        commands.push({
          caption: `磁力检测已暂停，重试（${host}）`,
          onClick: () => {
            this.tripped = false
            this.consecutiveFaults = 0
            this.syncState()
          },
        })
      }
      else {
        commands.push({
          caption: `停用磁力检测（${host}）`,
          onClick: () => {
            const result = addExcludedHost(host)
            if (!result.ok) {
              if (result.unavailable)
                this.setSettingsUnavailable(result.settings)
              return
            }
            this.applySettings(result.settings)
          },
        })
      }
    }

    for (const command of commands) {
      try {
        const id = GM_registerMenuCommand(command.caption, command.onClick)
        this.menuCommandIds.push(id)
      }
      catch {}
    }
  }
}
