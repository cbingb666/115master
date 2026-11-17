import { Dialog, Drawer } from '@115master/ui'
import { useMediaQuery } from '@vueuse/core'
import { computed, defineComponent, onBeforeUnmount, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { showLogin } from '@/app/login'
import { useCloudDownloadAction } from '@/hooks/useDriveAction/useCloudDownloadAction'
import { useUserAqStore } from '@/store/userAq'
import { drive115 } from '@/utils/drive115Instance'
import OfflineTaskPanel from './OfflineTaskPanel'
import { offlineTasksOpen } from './runtime'
import { useOfflineTasks } from './useOfflineTasks'

export default defineComponent({
  name: 'OfflineTaskHost',
  setup() {
    const router = useRouter()
    const route = useRoute()
    const user = useUserAqStore()
    const account = computed(() => String(user.state?.data?.uid ?? ''))
    const desktop = useMediaQuery('(min-width: 640px)')
    const creating = ref(false)
    const action = useCloudDownloadAction()
    const tasks = useOfflineTasks({ account, enabled: offlineTasksOpen, offline: drive115.offline })
    let generation = 0
    let creation: AbortController | undefined

    watch([account, offlineTasksOpen], () => {
      generation++
      creation?.abort()
    }, { flush: 'sync' })
    watch(() => route.name, (name) => {
      if (name === 'login')
        offlineTasksOpen.value = false
    }, { immediate: true, flush: 'sync' })
    watch(account, (value, previous) => {
      if (previous && value !== previous)
        offlineTasksOpen.value = false
    }, { flush: 'sync' })
    onBeforeUnmount(() => offlineTasksOpen.value = false)

    async function create() {
      if (creating.value)
        return
      const current = generation
      const controller = new AbortController()
      creation = controller
      creating.value = true
      let created = false
      try {
        created = await action.cloudDownload(undefined, undefined, undefined, controller.signal)
      }
      finally {
        if (creation === controller)
          creation = undefined
        creating.value = false
      }
      if (created && current === generation && offlineTasksOpen.value)
        await tasks.refresh()
    }

    const update = (open: boolean) => offlineTasksOpen.value = open
    const panel = () => (
      <OfflineTaskPanel
        key={account.value}
        category={tasks.category.value}
        read={tasks.read.value}
        mutation={tasks.mutation.value}
        busy={tasks.busy.value || creating.value}
        creating={creating.value}
        notice={tasks.notice.value}
        onRefresh={tasks.refresh}
        onPage={tasks.goToPage}
        onCategory={tasks.setCategory}
        onRemove={tasks.remove}
        onRetry={tasks.retry}
        onCreate={create}
        onOpenDirectory={(cid) => {
          offlineTasksOpen.value = false
          void router.push(`/drive/${cid}`)
        }}
        onClose={() => update(false)}
        onLogin={() => {
          update(false)
          showLogin('请登录后查看离线任务')
        }}
      />
    )

    return () => desktop.value
      ? (
          <Drawer open={offlineTasksOpen.value} label="离线任务中心" placement="end" size="md" onUpdate:open={update}>
            {panel()}
          </Drawer>
        )
      : (
          <Dialog open={offlineTasksOpen.value} label="离线任务" size="lg" inset={false} onUpdate:open={update}>
            <div class="flex h-144 max-h-[calc(100dvh-1rem)] min-h-0 flex-col">
              {panel()}
            </div>
          </Dialog>
        )
  },
})
