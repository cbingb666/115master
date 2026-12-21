import { Drawer } from '@115master/ui'
import { computed, defineComponent, onBeforeUnmount, watch } from 'vue'
import { useRoute } from 'vue-router'
import { mediaIndexRuntime } from '@/mediaIndex'
import { historySessionSignal } from '@/pages/video/data/historyAccount'
import { useUserAqStore } from '@/store/userAq'
import MediaIndexPanel from './MediaIndexPanel'

export default defineComponent({
  name: 'MediaIndexHost',
  setup() {
    const route = useRoute()
    const user = useUserAqStore()
    const uid = computed(() => {
      const id = String(user.state?.data?.uid ?? '')
      return /^[1-9]\d*$/.test(id) ? id : ''
    })

    watch(uid, (next) => {
      void mediaIndexRuntime.bindAccount(next)
    }, { immediate: true, flush: 'sync' })

    watch(historySessionSignal, () => {
      void mediaIndexRuntime.invalidateSession()
    }, { flush: 'sync' })

    watch(() => route.name, (name) => {
      if (name === 'login')
        mediaIndexRuntime.panelOpen.value = false
    }, { immediate: true, flush: 'sync' })

    onBeforeUnmount(() => {
      mediaIndexRuntime.panelOpen.value = false
    })

    return () => (
      <Drawer
        open={mediaIndexRuntime.panelOpen.value}
        label="影片刮削"
        size="md"
        overlayHandle
        class="[--ui-drawer-size:26rem] max-sm:[--ui-drawer-size:34rem]"
        onUpdate:open={(open: boolean) => {
          mediaIndexRuntime.panelOpen.value = open
        }}
      >
        <MediaIndexPanel
          status={mediaIndexRuntime.status.value}
          sidebarLabel={mediaIndexRuntime.sidebarStatus.value.label}
          sidebarTone={mediaIndexRuntime.sidebarStatus.value.tone}
          logs={mediaIndexRuntime.recentLogs.value}
          onEnable={consent => mediaIndexRuntime.enableWithConsent(consent)}
          onUpdateConsent={consent => mediaIndexRuntime.updateConsent(consent)}
          onPause={() => mediaIndexRuntime.pause()}
          onResume={() => mediaIndexRuntime.resume()}
          onDelta={() => mediaIndexRuntime.startDelta()}
          onFullForce={() => mediaIndexRuntime.startFullForce()}
          onRetryFailed={() => mediaIndexRuntime.retryFailed()}
          onStopActive={() => mediaIndexRuntime.stopActive()}
          onCancelQueued={reqId => mediaIndexRuntime.cancelQueued(reqId)}
          onClearLocal={() => mediaIndexRuntime.clearLocal()}
          onClose={() => {
            mediaIndexRuntime.panelOpen.value = false
          }}
        />
      </Drawer>
    )
  },
})
