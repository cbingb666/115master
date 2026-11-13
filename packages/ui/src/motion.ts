import type { Ref } from 'vue'
import { computed, effectScope, shallowRef, watch } from 'vue'

export type MotionPreference = 'system' | 'reduce' | 'standard'

const preference = shallowRef<MotionPreference>('system')
const systemReduced = shallowRef(false)
const reduced = computed(() => preference.value === 'system' ? systemReduced.value : preference.value === 'reduce')
let media: MediaQueryList | undefined
let documentBound = false
const lifetime = effectScope(true)

function initialize() {
  if (media || typeof window === 'undefined' || typeof window.matchMedia !== 'function')
    return
  media = window.matchMedia('(prefers-reduced-motion: reduce)')
  const query = media
  systemReduced.value = query.matches
  query.addEventListener('change', () => systemReduced.value = query.matches)
}

/** Shared application preference; components and command handlers receive the same readonly value. */
export function useReducedMotion(): Readonly<Ref<boolean>> {
  initialize()
  return reduced
}

/** Projects the application preference into an additional CSS tree, including a ShadowRoot host's content. */
export function bindMotionRoot(root: HTMLElement): () => void {
  const previous = root.getAttribute('data-ui-motion')
  const stop = watch(useReducedMotion(), value => root.setAttribute('data-ui-motion', value ? 'reduce' : 'standard'), {
    immediate: true,
    flush: 'sync',
  })
  return () => {
    stop()
    if (previous === null)
      root.removeAttribute('data-ui-motion')
    else
      root.setAttribute('data-ui-motion', previous)
  }
}

/** Application storage owns the chosen mode; UI only resolves and publishes its motion behavior. */
export function setMotionPreference(mode: MotionPreference): void {
  initialize()
  preference.value = mode
  if (!documentBound && typeof document !== 'undefined') {
    lifetime.run(() => bindMotionRoot(document.documentElement))
    documentBound = true
  }
}
