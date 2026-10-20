import { vi } from 'vitest'

/** jsdom 不提供布局与滚动；仅补齐浏览器边界，保留真实虚拟列表。 */
export function viewport() {
  const descriptor = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollTo')
  Object.defineProperty(HTMLElement.prototype, 'scrollTo', {
    configurable: true,
    value(this: HTMLElement, options: ScrollToOptions) {
      this.scrollTop = options.top ?? 0
    },
  })
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(600)
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(768)
  return () => {
    vi.restoreAllMocks()
    if (descriptor) {
      Object.defineProperty(HTMLElement.prototype, 'scrollTo', descriptor)
      return
    }
    Reflect.deleteProperty(HTMLElement.prototype, 'scrollTo')
  }
}
