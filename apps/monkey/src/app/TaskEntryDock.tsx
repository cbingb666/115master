import type { ResponsivePanelActions, ResponsivePanelTrigger } from '@115master/ui'
import { Button, Pill, ResponsivePanel } from '@115master/ui'
import { useMediaQuery } from '@vueuse/core'
import { computed, defineComponent } from 'vue'
import OfflineTaskButton from '@/components/OfflineTasks/OfflineTaskButton'
import { offlineActiveCount, offlineTasksOpen, openOfflineTasks } from '@/components/OfflineTasks/runtime'
import UploadButton from '@/components/Uploads/UploadButton'
import { I, Icon } from '@/icons'
import { summarize } from '@/uploads/presentation'
import { uploads } from '@/uploads/runtime'

export default defineComponent({
  name: 'TaskEntryDock',
  setup() {
    const compact = useMediaQuery('(width < 40rem), ((pointer: coarse) and (height <= 30rem))')
    const activeCount = computed(() => offlineActiveCount.value + summarize(uploads.tasks.value).pending)

    function openUpload() {
      uploads.open.value = true
    }

    return () => (
      <div
        v-show={!uploads.open.value && !offlineTasksOpen.value}
        class="ui-z-fab app-compact:bottom-[calc(9rem+env(safe-area-inset-bottom))] fixed right-[max(1rem,env(safe-area-inset-right))] bottom-[calc(6rem+env(safe-area-inset-bottom))] flex flex-col items-end gap-3"
      >
        {compact.value
          ? (
              <ResponsivePanel title="任务" placement="top-end">
                {{
                  target: (trigger: ResponsivePanelTrigger) => (
                    <Pill as="div" variant="floating" size="lg" class="inline-flex p-0">
                      <Button {...trigger} aria-label="打开任务" variant="ghost" size="lg" shape="circle" class="relative">
                        <Icon name={I.LIST} class="text-xl" aria-hidden="true" />
                        {(activeCount.value > 0 || uploads.scanning.value) && (
                          <span aria-hidden="true" class="badge badge-sm badge-primary pointer-events-none absolute -top-1 -right-1 min-w-5 border-0 px-1 tabular-nums">
                            {activeCount.value > 99 ? '99+' : activeCount.value || '…'}
                          </span>
                        )}
                      </Button>
                    </Pill>
                  ),
                  default: ({ close }: ResponsivePanelActions) => (
                    <div class="flex min-w-40 flex-col gap-1 p-2">
                      <Button
                        variant="ghost"
                        class="min-h-11 justify-start"
                        onClick={() => {
                          close()
                          openOfflineTasks()
                        }}
                      >
                        <Icon name={I.LINK} aria-hidden="true" />
                        离线任务
                      </Button>
                      <Button
                        variant="ghost"
                        class="min-h-11 justify-start"
                        onClick={() => {
                          close()
                          openUpload()
                        }}
                      >
                        <Icon name={I.FILE_UPLOAD} aria-hidden="true" />
                        上传任务
                      </Button>
                    </div>
                  ),
                }}
              </ResponsivePanel>
            )
          : (
              <>
                <OfflineTaskButton activeCount={offlineActiveCount.value} onOpen={openOfflineTasks} />
                <UploadButton tasks={uploads.tasks.value} scanning={uploads.scanning.value} onOpen={openUpload} />
              </>
            )}
      </div>
    )
  },
})
