import { defineComponent } from 'vue'
import OfflineTaskButton from '@/components/OfflineTasks/OfflineTaskButton'
import { offlineActiveCount, offlineTasksOpen, openOfflineTasks } from '@/components/OfflineTasks/runtime'
import UploadButton from '@/components/Uploads/UploadButton'
import { uploads } from '@/uploads/runtime'

export default defineComponent({
  name: 'TaskEntryDock',
  setup() {
    return () => (
      <div
        v-show={!uploads.open.value && !offlineTasksOpen.value}
        class="ui-z-fab app-compact:bottom-[calc(9rem+env(safe-area-inset-bottom))] fixed right-[max(1rem,env(safe-area-inset-right))] bottom-[calc(6rem+env(safe-area-inset-bottom))] flex flex-col items-end gap-3"
      >
        <OfflineTaskButton activeCount={offlineActiveCount.value} onOpen={openOfflineTasks} />
        <UploadButton tasks={uploads.tasks.value} scanning={uploads.scanning.value} onOpen={() => uploads.open.value = true} />
      </div>
    )
  },
})
