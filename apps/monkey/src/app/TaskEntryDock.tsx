import { Button, Drawer, DrawerHeader, DrawerTitle, Pill } from '@115master/ui'
import { computed, defineComponent, ref, Teleport, useId, watch } from 'vue'
import { drivePreviewOpen } from '@/app/drivePreview'
import { galleryHeader } from '@/app/galleryHeader'
import { backgroundTasks } from '@/backgroundTasks'
import OfflineTaskButton from '@/components/OfflineTasks/OfflineTaskButton'
import { offlineActiveCount, offlineTasksOpen, openOfflineTasks } from '@/components/OfflineTasks/runtime'
import UploadButton from '@/components/Uploads/UploadButton'
import { useAppCompact } from '@/hooks/useAppCompact'
import { I, Icon } from '@/icons'
import { formatUploadBadgeCount, summarize } from '@/uploads/presentation'
import { uploads } from '@/uploads/runtime'

export default defineComponent({
  name: 'TaskEntryDock',
  setup() {
    const compact = useAppCompact()
    const uploadSummary = computed(() => summarize(uploads.tasks.value))
    const activeCount = computed(() => offlineActiveCount.value + uploadSummary.value.pending)
    const failedCount = computed(() => uploadSummary.value.failed)
    const hasProgress = computed(() => activeCount.value > 0 || !!uploads.scanning.value)
    const compactLabel = computed(() => failedCount.value > 0 ? `打开任务（${failedCount.value} 项上传失败）` : '打开任务')
    const hiddenByBackgroundTray = computed(() => !compact.value && backgroundTasks.visibleTasks.value.length > 0 && backgroundTasks.expanded.value)
    const pickerId = useId()
    const picking = ref(false)
    let pickerTrigger: HTMLElement | undefined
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
      if (task)
        pickerTrigger?.focus({ preventScroll: true })
      if (task === 'offline')
        openOfflineTasks()
      if (task === 'upload')
        openUpload()
    }

    const inline = computed(() => compact.value && !!galleryHeader.value?.task)
    return () => (
      <Teleport to={galleryHeader.value?.task ?? 'body'} disabled={!inline.value}>
        <div
          v-show={!uploads.open.value && !offlineTasksOpen.value && !hiddenByBackgroundTray.value}
          data-app-task-entry=""
          data-app-drive-preview={drivePreviewOpen.value ? '' : undefined}
          class={inline.value ? 'relative' : 'ui-z-fab app-compact:bottom-[calc(9rem+env(safe-area-inset-bottom))] fixed right-[max(1rem,env(safe-area-inset-right))] bottom-[calc(6rem+env(safe-area-inset-bottom))] flex flex-col items-end gap-3'}
        >
          {compact.value
            ? (
                <Pill as="div" variant="floating" size="lg" class={inline.value ? 'contents!' : 'inline-flex p-0'}>
                  <Button
                    aria-label={compactLabel.value}
                    aria-haspopup="dialog"
                    aria-expanded={picking.value}
                    aria-controls={pickerId}
                    variant="ghost"
                    size="lg"
                    shape={!inline.value && failedCount.value > 0 ? undefined : 'circle'}
                    class={['relative', inline.value && 'size-11', !inline.value && failedCount.value > 0 && 'gap-2 rounded-full px-3.5']}
                    onClick={(event) => {
                      pickerTrigger = event.currentTarget as HTMLElement
                      picking.value = true
                    }}
                  >
                    <Icon name={I.INVERT} class={['text-xl', failedCount.value > 0 && 'ui-text-error']} aria-hidden="true" />
                    {failedCount.value > 0 && (
                      <span
                        aria-hidden="true"
                        data-task-failure-label=""
                        data-task-badge={!hasProgress.value ? '' : undefined}
                        data-task-badge-tone="error"
                        class={['badge badge-error badge-sm pointer-events-none border-0 px-1.5 font-medium whitespace-nowrap tabular-nums', inline.value && 'absolute -top-1 -right-1']}
                      >
                        {inline.value ? formatUploadBadgeCount(failedCount.value) : `上传失败 ${formatUploadBadgeCount(failedCount.value)}`}
                      </span>
                    )}
                    {hasProgress.value && (!inline.value || !failedCount.value) && (
                      <span aria-hidden="true" data-task-badge="" class="badge badge-sm badge-primary pointer-events-none absolute -top-1 -right-1 min-w-5 border-0 px-1 tabular-nums">
                        {activeCount.value ? formatUploadBadgeCount(activeCount.value) : '…'}
                      </span>
                    )}
                  </Button>
                </Pill>
              )
            : (
                <>
                  <OfflineTaskButton activeCount={offlineActiveCount.value} onOpen={openOfflineTasks} />
                  <UploadButton badgeOnly={!!galleryHeader.value} tasks={uploads.tasks.value} scanning={uploads.scanning.value} onOpen={openUpload} />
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
                    <Icon name={I.FILE_UPLOAD} class={failedCount.value > 0 ? 'ui-text-error' : undefined} aria-hidden="true" />
                    <span>上传任务</span>
                    {failedCount.value > 0 && (
                      <span data-task-failure-label="" class="badge badge-error badge-sm ml-auto border-0 px-1.5 font-medium whitespace-nowrap tabular-nums">
                        {`${formatUploadBadgeCount(failedCount.value)} 项失败`}
                      </span>
                    )}
                  </Button>
                </div>
              </section>
            </Drawer>
          )}
        </div>
      </Teleport>
    )
  },
})
