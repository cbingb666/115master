import type { Release } from '@/components/Releases/releases'
import { useModalMonitor } from '@115master/ui'
import { defineComponent, onScopeDispose, shallowRef, watch, watchPostEffect } from 'vue'
import { useRoute } from 'vue-router'
import { loadCurrentRelease } from '@/components/Releases/releases'
import { UpdateDialog } from '@/components/Releases/UpdateDialog'
import { pendingUpdate } from '@/components/Releases/version'
import { isReturningSession, useSponsorBoot } from '@/components/Sponsor/useSponsorBoot'
import { isSpaceRoute } from './routes'

export const SpacePrompt = defineComponent({
  name: 'SpacePrompt',
  props: { ready: Boolean },
  setup(props) {
    const route = useRoute()
    const modal = useModalMonitor()
    const release = shallowRef<Release>()
    const waiting = new AbortController()
    const { signal } = waiting
    let update: boolean | undefined
    let sponsorEligible = false
    let leftPlayer = false
    let unlock: (() => void) | undefined

    function cancel() {
      waiting.abort()
    }

    function closed() {
      release.value = undefined
      unlock?.()
      unlock = undefined
    }

    onScopeDispose(() => {
      cancel()
      closed()
    })

    function idle() {
      return !signal.aborted && !document.hidden && document.hasFocus() && !modal.active.value
    }

    async function showUpdate() {
      const deadline = performance.now() + 2500
      await navigator.locks?.request('115master-release', { ifAvailable: true }, async (lock) => {
        if (!lock || !idle() || !pendingUpdate())
          return
        const item = await loadCurrentRelease()
        if (!item || !idle() || performance.now() > deadline || !pendingUpdate())
          return
        cancel()
        release.value = item
        await new Promise<void>(resolve => unlock = resolve)
      })
    }

    function prompt() {
      if (!idle())
        return
      if (update) {
        void showUpdate().then(cancel, cancel)
      }
      else {
        cancel()
        if (sponsorEligible)
          useSponsorBoot()
      }
    }

    watch(() => route.fullPath, () => {
      if (update !== undefined) {
        cancel()
        closed()
      }
    })

    const stop = watchPostEffect(() => {
      if (!isSpaceRoute(route.name)) {
        if (route.name === 'video')
          leftPlayer = true
        return
      }
      if (update === undefined) {
        update = pendingUpdate()
        sponsorEligible = isReturningSession() && route.name !== 'library' && route.name !== 'library-film'
        for (const type of ['pointerdown', 'click', 'keydown', 'wheel', 'touchstart', 'dragenter', 'pagehide', 'visibilitychange'])
          window.addEventListener(type, cancel, { capture: true, passive: true, signal })
        window.addEventListener('blur', cancel, { signal })
      }
      if (!idle() || (update && leftPlayer)) {
        stop()
        cancel()
        return
      }
      if (!props.ready)
        return
      stop()
      if (window.requestIdleCallback)
        window.requestIdleCallback(prompt, { timeout: 500 })
      else
        requestAnimationFrame(prompt)
    })

    return () => release.value && <UpdateDialog release={release.value} onClosed={closed} />
  },
})
