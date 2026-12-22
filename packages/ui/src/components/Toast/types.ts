import type { Component, ShallowRef, VNode, VNodeChild } from 'vue'

export type ToastType = 'success' | 'info' | 'warning' | 'error' | 'loading'

export type ToastSurface = 'floating' | 'overlay'

export type ToastContent = string | Component | (() => VNodeChild) | VNode

export interface ToastAction {
  label: string
  onClick: () => void | Promise<void>
  /** 点击操作后自动关闭通知，默认 true。 */
  closeOnClick?: boolean
}

export interface ToastOptions {
  id?: string
  dedupeKey?: string
  type?: ToastType
  title?: string
  content?: ToastContent
  description?: string
  /** 自动关闭时长（毫秒）；0 表示常驻不自动关闭。 */
  duration?: number
  closable?: boolean
  compact?: boolean
  action?: ToastAction
  className?: string
  onClose?: () => void
  /** @deprecated 兼容旧签名，等价于 onClose */
  closeCallback?: () => void
}

export interface ToastPromiseMessages<T> {
  loading: string | ToastOptions
  success: string | ((value: T) => string | ToastOptions)
  error: string | ((error: unknown) => string | ToastOptions)
}

export interface ToastHandle {
  readonly id: string
  update: (patch: Partial<ToastOptions>) => void
  dismiss: () => void
  /** @deprecated 兼容旧签名，等价于 dismiss */
  hide: () => void
  /** @deprecated 兼容旧签名，等价于 dismiss */
  destroy: () => void
}

export type ToastEntryPhase = 'entering' | 'open' | 'leaving'

export interface ToastEntry {
  readonly id: string
  dedupeKey: string
  type: ToastType
  title?: string
  content?: ToastContent
  description?: string
  duration: number
  remaining: number
  closable: boolean
  compact: boolean
  action?: ToastAction
  actionPending: boolean
  className?: string
  count: number
  createdAt: number
  updatedAt: number
  bumpedAt: number
  morphedAt: number
  phase: ToastEntryPhase
  timerGeneration: number
  onClose?: () => void
}

export interface ToastContextState {
  surface?: ToastSurface
  /** 顶部安全区附加偏移（CSS 长度或表达式，例如播放器 HUD / CaptureDock 高度） */
  topOffset?: string
  /** 宿主页面 Shadow DOM 外轮廓对比度增强 */
  hostIsolated?: boolean
  /** 局部全屏或自定义挂载节点 */
  portalTarget?: HTMLElement | null
  /** 阻断 Toast 内部按钮的 Enter / Space 冒泡至播放器全局快捷键 */
  stopActivationKeys?: boolean
}

export interface ToastPipMirror {
  container: HTMLElement
  window?: Window | null
}

export interface ToastServiceOptions {
  /** 队列最大保留条数，默认 5 */
  maxQueue?: number
  /** 重复合并时间窗（毫秒），默认 3000 */
  dedupeWindowMs?: number
  /** 退场动画时长（毫秒），默认 160 */
  exitDurationMs?: number
  /** 悬停/聚焦离开后不足该时长时补足（毫秒），默认 1200 */
  resumeMinRemainingMs?: number
}

export interface ToastService {
  readonly entries: ShallowRef<readonly ToastEntry[]>
  readonly paused: ShallowRef<boolean>
  readonly context: ShallowRef<ToastContextState>
  readonly pipMirror: ShallowRef<ToastPipMirror | null>
  success: (message: string | ToastOptions, options?: ToastOptions) => ToastHandle
  info: (message: string | ToastOptions, options?: ToastOptions) => ToastHandle
  warning: (message: string | ToastOptions, options?: ToastOptions) => ToastHandle
  error: (message: string | ToastOptions, options?: ToastOptions) => ToastHandle
  loading: (message: string | ToastOptions, options?: ToastOptions) => ToastHandle
  promise: <T>(
    task: Promise<T> | (() => Promise<T>),
    messages: ToastPromiseMessages<T>,
  ) => Promise<T>
  create: (options: ToastOptions) => ToastHandle
  update: (id: string, patch: Partial<ToastOptions>) => void
  dismiss: (id?: string, options?: { immediate?: boolean }) => void
  clear: () => void
  pause: (reason: string) => void
  resume: (reason: string) => void
  runAction: (id: string) => Promise<void>
  registerContext: (source: () => ToastContextState) => () => void
  registerPipMirror: (mirror: ToastPipMirror) => () => void
}

export interface HostToastOptions {
  id?: string
  service?: ToastService
  styles?: string
  theme?: 'light' | 'dark' | (() => 'light' | 'dark')
  container?: HTMLElement
  shadowMode?: 'open' | 'closed'
}

export interface HostToastHandle {
  readonly service: ToastService
  readonly host: HTMLDivElement
  readonly shadowRoot: ShadowRoot
  unmount: () => void
}
