import type { OfflineScrollPosition } from './OfflineTaskPanel'
import { GM_addValueChangeListener, GM_removeValueChangeListener } from '$'
import { Drawer } from '@115master/ui'
import { useMediaQuery } from '@vueuse/core'
import { getActivePinia } from 'pinia'
import { computed, defineComponent, onBeforeUnmount, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { showLogin } from '@/app/login'
import GM_VALUE_KEY from '@/constants/gm.value.key'
import { useCloudDownloadAction } from '@/hooks/useDriveAction/useCloudDownloadAction'
import { useMediaLibraryStore } from '@/mediaLibrary'
import { useUserAqStore } from '@/store/userAq'
import { drive115 } from '@/utils/drive115Instance'
import OfflineTaskPanel from './OfflineTaskPanel'
import { notifyOfflineTasksChanged, offlineActiveCount, offlineTasksOpen, offlineTasksRevision } from './runtime'
import { useOfflineTasks } from './useOfflineTasks'

export default defineComponent({
  name: 'OfflineTaskHost',
  setup() {
    const router = useRouter()
    const route = useRoute()
    const user = useUserAqStore()
    const account = computed(() => String(user.state?.data?.uid ?? ''))
    const desktop = useMediaQuery('(min-width: 40rem)')
    const creating = ref(false)
    const action = useCloudDownloadAction()
    const mediaLibrary = getActivePinia() ? useMediaLibraryStore() : undefined
    const tasks = useOfflineTasks({ account, enabled: offlineTasksOpen, offline: drive115.offline })
    const notifiedCompletedHashes = new Set<string>()
    let generation = 0
    let creation: AbortController | undefined
    let scrollPosition: OfflineScrollPosition | undefined

    watch(tasks.activeCount, (value, previous) => {
      offlineActiveCount.value = value
      // 活动离线任务数量减少时（代表有任务刚落盘），若影库已开启则按后台自动匹配开关轻量触发一次检查
      if (previous !== undefined && value < previous && mediaLibrary?.isEnabled)
        void mediaLibrary.triggerIncrementalSync({ reason: 'background' })
    }, { immediate: true })
    watch(tasks.read, (readState) => {
      if (readState.kind !== 'ready' || !mediaLibrary?.isEnabled)
        return
      for (const task of readState.page.tasks) {
        const completed = task.status === 2 && (task.move === 1 || task.move === 2)
        if (!completed || !task.directoryId || notifiedCompletedHashes.has(task.hash))
          continue
        notifiedCompletedHashes.add(task.hash)
        void mediaLibrary.notifyOfflineCompleted({
          dirId: task.directoryId,
          taskHash: task.hash,
        })
      }
    })
    watch(offlineTasksRevision, () => {
      if (!account.value)
        return
      if (offlineTasksOpen.value && tasks.category.value === 'active')
        return
      void tasks.refreshActiveCount()
    })
    watch([account, offlineTasksOpen], () => {
      generation++
      creation?.abort()
    }, { flush: 'sync' })
    watch(() => route.name, (name) => {
      if (name === 'login')
        offlineTasksOpen.value = false
    }, { immediate: true, flush: 'sync' })
    watch(account, (value, previous) => {
      scrollPosition = undefined
      notifiedCompletedHashes.clear()
      if (previous && value !== previous)
        offlineTasksOpen.value = false
    }, { flush: 'sync' })
    let magnetListenerId: number | string | undefined
    try {
      if (typeof GM_addValueChangeListener === 'function') {
        magnetListenerId = GM_addValueChangeListener(GM_VALUE_KEY.MAGNET_OFFLINE_CHANGED_AT, (_key, _prev, next) => {
          if (typeof next === 'number')
            notifyOfflineTasksChanged()
        })
      }
    }
    catch {}
    onBeforeUnmount(() => {
      if (magnetListenerId !== undefined && typeof GM_removeValueChangeListener === 'function') {
        try {
          GM_removeValueChangeListener(magnetListenerId)
        }
        catch {}
      }
      offlineTasksOpen.value = false
      offlineActiveCount.value = 0
    })

    async function create(notifySuccess: (message: string) => void) {
      if (creating.value)
        return
      const current = generation
      const controller = new AbortController()
      creation = controller
      creating.value = true
      let created = false
      try {
        created = await action.cloudDownload(undefined, undefined, undefined, controller.signal, notifySuccess)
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
    return () => {
      const uid = account.value
      return (
        <Drawer open={offlineTasksOpen.value} label={desktop.value ? '离线任务中心' : '离线任务'} size="md" overlayHandle class="[--ui-drawer-size:28rem] max-sm:[--ui-drawer-size:36rem]" onUpdate:open={update}>
          <OfflineTaskPanel
            open={offlineTasksOpen.value}
            scrollPosition={scrollPosition}
            category={tasks.category.value}
            read={tasks.read.value}
            mutation={tasks.mutation.value}
            busy={tasks.busy.value || creating.value}
            creating={creating.value}
            onRefresh={tasks.refresh}
            onPage={tasks.goToPage}
            onCategory={tasks.setCategory}
            onRemove={tasks.remove}
            onRetry={tasks.retry}
            onSavePosition={(position) => {
              if (uid === account.value)
                scrollPosition = position
            }}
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
        </Drawer>
      )
    }
  },
})
