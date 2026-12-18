import { DndRoot, ModalHost, PopupHost, Watermark } from '@115master/ui'
import { GM_info } from 'vite-plugin-monkey/dist/client'
import { computed, defineComponent, onErrorCaptured, watch, watchPostEffect } from 'vue'
import { useRoute } from 'vue-router'
import DriveHistoryHost from '@/app/DriveHistoryHost'
import { appModal } from '@/app/modal'
import { isSpaceRoute } from '@/app/routes'
import TaskEntryDock from '@/app/TaskEntryDock'
import {
  GlobalSearchDialog,
  SponsorDialog,
  ToastContainer,
  useSponsorBoot,
} from '@/components'
import BackgroundTaskTray from '@/components/BackgroundTasks/BackgroundTaskTray'
import OfflineTaskHost from '@/components/OfflineTasks/OfflineTaskHost'
import { PreferencesDialog } from '@/components/Preferences'
import UploadHost from '@/components/Uploads/UploadHost'
import { startPendingHistoryBootSync } from '@/pages/video/data/historySync'
import { appLogger } from '@/utils/logger'

const Boot = defineComponent({
  setup() {
    const route = useRoute()
    const stopWaiting = watchPostEffect(() => {
      if (!isSpaceRoute(route.name))
        return
      stopWaiting()
      useSponsorBoot()
    })
    watch(() => route.name === 'login', (login, _, onCleanup) => {
      if (!login)
        onCleanup(startPendingHistoryBootSync())
    }, { immediate: true, flush: 'sync' })
    return () => null
  },
})

const App = defineComponent({
  name: 'App',
  setup() {
    const route = useRoute()
    const showTasks = computed(() => route.name !== 'login' && route.name !== 'mcp')
    const scriptName = GM_info?.script?.name

    onErrorCaptured((cause, _instance, info) => {
      appLogger.error('Vue error captured', info, cause)
    })

    return () => {
      return (
        <PopupHost>
          <DndRoot>
            <ModalHost service={appModal}>
              <Boot />
              <SponsorDialog key={isSpaceRoute(route.name) ? 'space' : 'other'} />
              <ToastContainer>
                <GlobalSearchDialog />
                <PreferencesDialog />
                {showTasks.value && route.name !== 'video' && <TaskEntryDock />}
                {showTasks.value && <BackgroundTaskTray />}
                {showTasks.value && <UploadHost />}
                {showTasks.value && <OfflineTaskHost />}
                <DriveHistoryHost />
              </ToastContainer>
              {import.meta.env.DEV && route.name !== 'video' && scriptName && (
                <Watermark
                  content={scriptName}
                  opacity={0.09}
                  class="ui-z-watermark pointer-events-none fixed inset-0"
                />
              )}
            </ModalHost>
          </DndRoot>
        </PopupHost>
      )
    }
  },
})

export default App
