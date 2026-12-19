import { Button, Drawer, DrawerHeader, DrawerTitle, Pill } from '@115master/ui'
import { computed, defineComponent, ref, useId, watch } from 'vue'
import { drivePreviewOpen } from '@/app/drivePreview'
import { backgroundTasks } from '@/backgroundTasks'
import OfflineTaskButton from '@/components/OfflineTasks/OfflineTaskButton'
import { offlineActiveCount, offlineTasksOpen, openOfflineTasks } from '@/components/OfflineTasks/runtime'
import UploadButton from '@/components/Uploads/UploadButton'
import { useAppCompact } from '@/hooks/useAppCompact'
import { I, Icon } from '@/icons'
import { summarize } from '@/uploads/presentation'
import { uploads } from '@/uploads/runtime'

export default defineComponent({
  name: 'TaskEntryDock',
  setup() {
    const compact = useAppCompact()
    const activeCount = computed(() => offlineActiveCount.value + summarize(uploads.tasks.value).pending)
    const hiddenByBackgroundTray = computed(() => !compact.value && backgroundTasks.visibleTasks.value.length > 0 && backgroundTasks.expanded.value)
    const pickerId = useId()
    const picking = ref(false)
    let selected: 'offline' | 'upload' | undefined

    watch(compact, (active) => {
      if (!active) {
        selected = undefined
        picking.value = false
      }
    })

    function openUpload() {
      uploads.open.value = true
    }

    function pick(task: 'offline' | 'upload') {
      selected = task
      picking.value = false
    }

    function openSelected() {
      const task = selected
      selected = undefined
      if (task === 'offline')
        openOfflineTasks()
      if (task === 'upload')
        openUpload()
    }

    return () => (
      <div
        v-show={!uploads.open.value && !offlineTasksOpen.value && !hiddenByBackgroundTray.value}
        data-app-task-entry=""
        data-app-drive-preview={drivePreviewOpen.value ? '' : undefined}
        class="ui-z-fab app-compact:bottom-[calc(9rem+env(safe-area-inset-bottom))] fixed right-[max(1rem,env(safe-area-inset-right))] bottom-[calc(6rem+env(safe-area-inset-bottom))] flex flex-col items-end gap-3"
      >
        {compact.value
          ? (
              <Pill as="div" variant="floating" size="lg" class="inline-flex p-0">
                <Button aria-label="打开任务" aria-haspopup="dialog" aria-expanded={picking.value} aria-controls={pickerId} variant="ghost" size="lg" shape="circle" class="relative" onClick={() => picking.value = true}>
                  <Icon name={I.INVERT} class="text-xl" aria-hidden="true" />
                  {(activeCount.value > 0 || uploads.scanning.value) && (
                    <span aria-hidden="true" class="badge badge-sm badge-primary pointer-events-none absolute -top-1 -right-1 min-w-5 border-0 px-1 tabular-nums">
                      {activeCount.value > 99 ? '99+' : activeCount.value || '…'}
                    </span>
                  )}
                </Button>
              </Pill>
            )
          : (
              <>
                <OfflineTaskButton activeCount={offlineActiveCount.value} onOpen={openOfflineTasks} />
                <UploadButton tasks={uploads.tasks.value} scanning={uploads.scanning.value} onOpen={openUpload} />
              </>
            )}
        {compact.value && (
          <Drawer open={picking.value} label="任务" placement="bottom" size="sm" onUpdate:open={value => picking.value = value} onClosed={openSelected}>
            <section id={pickerId} class="flex flex-col pb-[max(1rem,env(safe-area-inset-bottom))]">
              <DrawerHeader>
                <DrawerTitle>任务</DrawerTitle>
              </DrawerHeader>
              <div class="flex flex-col gap-1 px-4">
                <Button variant="ghost" class="min-h-11 justify-start" onClick={() => pick('offline')}>
                  <Icon name={I.LINK} aria-hidden="true" />
                  离线任务
                </Button>
                <Button variant="ghost" class="min-h-11 justify-start" onClick={() => pick('upload')}>
                  <Icon name={I.FILE_UPLOAD} aria-hidden="true" />
                  上传任务
                </Button>
              </div>
            </section>
          </Drawer>
        )}
      </div>
    )
  },
})
