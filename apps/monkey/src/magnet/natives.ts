import { GM_xmlhttpRequest } from 'vite-plugin-monkey/dist/client'

export interface NativeSnapshot {
  call: typeof Function.prototype.call
  objectCreate: typeof Object.create
  jsonParse: typeof JSON.parse
  URL: typeof URL
  URLSearchParams: typeof URLSearchParams
  AbortController: typeof AbortController
  attachShadow: typeof Element.prototype.attachShadow
  createElement: typeof Document.prototype.createElement
  elementFromPoint?: typeof Document.prototype.elementFromPoint
  windowAddEventListener: typeof Window.prototype.addEventListener
  documentAddEventListener: typeof Document.prototype.addEventListener
  addEventListener: typeof EventTarget.prototype.addEventListener
  removeEventListener: typeof EventTarget.prototype.removeEventListener
  isTrustedGetter?: (this: Event) => boolean
  CSSStyleSheet?: typeof CSSStyleSheet
  replaceSync?: typeof CSSStyleSheet.prototype.replaceSync
  gmXmlHttpRequest?: typeof GM_xmlhttpRequest
}

let snapshot: NativeSnapshot | undefined

/** 在 document-start 同步快照原生内建方法与构造器，抵御第三方页面运行期原型链篡改并兼容用户脚本 Proxy 沙箱。 */
export function captureNatives(): NativeSnapshot {
  if (snapshot)
    return snapshot

  const win = typeof window !== 'undefined' ? window : undefined
  const doc = typeof document !== 'undefined' ? document : undefined
  const EventCtor = win?.Event ?? (typeof Event !== 'undefined' ? Event : undefined)
  const EventTargetCtor = win?.EventTarget ?? EventTarget
  const ElementCtor = win?.Element ?? Element
  const DocumentCtor = win?.Document ?? Document
  const AbortControllerCtor = win?.AbortController ?? AbortController
  let isTrustedDesc: PropertyDescriptor | undefined
  if (EventCtor) {
    try {
      isTrustedDesc = Object.getOwnPropertyDescriptor(new EventCtor(''), 'isTrusted')
    }
    catch {}
    isTrustedDesc ??= Object.getOwnPropertyDescriptor(EventCtor.prototype, 'isTrusted')
  }

  const sheetCtor = typeof win?.CSSStyleSheet === 'function'
    ? win.CSSStyleSheet
    : typeof CSSStyleSheet === 'function'
      ? CSSStyleSheet
      : undefined
  const sheetReplaceSync = sheetCtor && typeof sheetCtor.prototype?.replaceSync === 'function'
    ? sheetCtor.prototype.replaceSync
    : undefined

  snapshot = Object.freeze({
    call: Function.prototype.call,
    objectCreate: Object.create,
    jsonParse: JSON.parse,
    URL,
    URLSearchParams,
    AbortController: AbortControllerCtor,
    attachShadow: ElementCtor.prototype.attachShadow,
    createElement: (doc ? doc.createElement.bind(doc) : DocumentCtor.prototype.createElement) as typeof Document.prototype.createElement,
    elementFromPoint: doc && typeof doc.elementFromPoint === 'function'
      ? doc.elementFromPoint.bind(doc)
      : undefined,
    windowAddEventListener: (win ? win.addEventListener.bind(win) : EventTargetCtor.prototype.addEventListener) as typeof Window.prototype.addEventListener,
    documentAddEventListener: (doc ? doc.addEventListener.bind(doc) : EventTargetCtor.prototype.addEventListener) as typeof Document.prototype.addEventListener,
    addEventListener: EventTargetCtor.prototype.addEventListener,
    removeEventListener: EventTargetCtor.prototype.removeEventListener,
    isTrustedGetter: typeof isTrustedDesc?.get === 'function'
      ? (isTrustedDesc.get as (this: Event) => boolean)
      : undefined,
    CSSStyleSheet: sheetCtor,
    replaceSync: sheetReplaceSync,
    gmXmlHttpRequest: typeof GM_xmlhttpRequest === 'function' ? GM_xmlhttpRequest : undefined,
  })
  return snapshot
}

export function getNatives(): NativeSnapshot {
  return snapshot ?? captureNatives()
}

export function createNullObject<T extends Record<string, unknown> = Record<string, unknown>>(): T {
  const { objectCreate } = getNatives()
  return objectCreate(null) as T
}

export function isTrustedEvent(event: Event): boolean {
  const { call, isTrustedGetter } = getNatives()
  if (isTrustedGetter) {
    try {
      return Boolean(call.call(isTrustedGetter, event))
    }
    catch {
      return false
    }
  }
  return Boolean(event.isTrusted)
}

/** 仅用于测试重置快照。 */
export function resetNativesForTest(): void {
  snapshot = undefined
}
