import { createSharedComposable, useEventListener } from '@vueuse/core'

/** Global Escape handlers must observe composition before they capture a key. */
export const useImeComposition = createSharedComposable(() => {
  let compositionTarget: EventTarget | null = null
  useEventListener(() => globalThis.document, 'compositionstart', (event) => {
    compositionTarget = event.target
  }, { capture: true })
  useEventListener(() => globalThis.document, 'compositionend', (event) => {
    if (compositionTarget === event.target)
      compositionTarget = null
  }, { capture: true })
  return (event: KeyboardEvent) => event.isComposing || event.keyCode === 229 || (compositionTarget !== null && compositionTarget === event.target)
})
