import { defineComponent } from 'vue'
import OfflineTaskButton from '@/components/OfflineTasks/OfflineTaskButton'
import { offlineTasksOpen, openOfflineTasks } from '@/components/OfflineTasks/runtime'
import UploadButton from '@/components/Uploads/UploadButton'
import { uploads } from '@/uploads/runtime'

export default defineComponent({
  name: 'TaskEntryDock',
  setup() {
    return () => !uploads.open.value && !offlineTasksOpen.value
      ? (
          <div class="ui-z-fab app-compact:bottom-[calc(4.5rem+env(safe-area-inset-bottom))] fixed right-[max(1rem,env(safe-area-inset-right))] bottom-[calc(1rem+env(safe-area-inset-bottom))] flex flex-col items-end gap-3">
            <OfflineTaskButton onOpen={openOfflineTasks} />
            <UploadButton tasks={uploads.tasks.value} scanning={uploads.scanning.value} onOpen={() => uploads.open.value = true} />
          </div>
        )
      : null
  },
})
