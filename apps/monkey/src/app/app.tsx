import { DndRoot, ModalHost, PopupHost, Watermark } from '@115master/ui'
import { GM_info } from 'vite-plugin-monkey/dist/client'
import { defineComponent, onErrorCaptured } from 'vue'
import { useRoute } from 'vue-router'
import DriveHistoryHost from '@/app/DriveHistoryHost'
import { appModal } from '@/app/modal'
import {
  GlobalSearchDialog,
  ToastContainer,
  useSponsorBoot,
} from '@/components'
import { PreferencesDialog } from '@/components/Preferences'
import UploadHost from '@/components/Uploads/UploadHost.vue'
import { appLogger } from '@/utils/logger'

const Boot = defineComponent({
  setup() {
    useSponsorBoot()
    return () => null
  },
})

const App = defineComponent({
  name: 'App',
  setup() {
    const route = useRoute()

    onErrorCaptured((err, instance, info) => {
      appLogger.error('Vue error captured:', err, instance, info)
      return false
    })

    return () => {
      return (
        <PopupHost>
          <DndRoot>
            <ModalHost service={appModal}>
              <Boot />
              <ToastContainer>
                <GlobalSearchDialog />
                <PreferencesDialog />
                <UploadHost />
                <DriveHistoryHost />
              </ToastContainer>
              {import.meta.env.DEV && route.name !== 'video' && (
                <Watermark
                  content={GM_info.script.name}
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
