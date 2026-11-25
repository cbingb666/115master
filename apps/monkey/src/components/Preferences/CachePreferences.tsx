import type { CacheGroupId } from '@/utils/cache/cacheManagement'
import { Button } from '@115master/ui'
import { format } from '@115master/utils'
import { computed, defineComponent, onBeforeUnmount, onMounted, ref } from 'vue'
import { useAppModal } from '@/app/modal'
import { I, Icon } from '@/icons'
import { CACHE_GROUP_INFO, clearAllCacheGroups, clearCacheGroup, getAllCacheGroupStats, getCacheGroupStats } from '@/utils/cache/cacheManagement'

const groups = (Object.keys(CACHE_GROUP_INFO) as CacheGroupId[]).map(id => ({ id, ...CACHE_GROUP_INFO[id] }))
type GroupId = CacheGroupId
type Stats = Awaited<ReturnType<typeof getCacheGroupStats>>
interface GroupState { stats?: Stats, error?: boolean }

function size(bytes: number) {
  return bytes === 0 ? '0 B' : format.fileSize(bytes)
}

const CachePreferences = defineComponent({
  name: 'CachePreferences',
  setup() {
    const modal = useAppModal()
    const states = ref<Partial<Record<GroupId, GroupState>>>({})
    const busy = ref(false)
    const loading = ref(true)
    const feedback = ref('')
    const failed = ref(false)
    let active = true
    let statsController: AbortController | undefined
    const total = computed(() => groups.reduce((sum, group) => {
      const stats = states.value[group.id]?.stats
      return { itemCount: sum.itemCount + (stats?.itemCount ?? 0), estimatedSize: sum.estimatedSize + (stats?.estimatedSize ?? 0) }
    }, { itemCount: 0, estimatedSize: 0 }))
    const incomplete = computed(() => groups.some(group => !states.value[group.id]?.stats))

    async function loadAll() {
      statsController?.abort()
      const controller = new AbortController()
      statsController = controller
      loading.value = true
      try {
        const results = await getAllCacheGroupStats(controller.signal)
        if (!active || controller.signal.aborted)
          return
        groups.forEach((group) => {
          const result = results.find(result => result.id === group.id)
          states.value[group.id] = result?.status === 'fulfilled' ? { stats: result.value } : { error: true }
        })
      }
      catch {
        if (!active || controller.signal.aborted)
          return
        groups.forEach(group => states.value[group.id] = { error: true })
      }
      finally {
        if (active && statsController === controller) {
          loading.value = false
          statsController = undefined
        }
      }
    }

    async function refresh() {
      if (busy.value)
        return
      busy.value = true
      feedback.value = ''
      try {
        await loadAll()
      }
      finally { busy.value = false }
    }

    async function retry(id: GroupId) {
      if (busy.value)
        return
      busy.value = true
      statsController?.abort()
      const controller = new AbortController()
      statsController = controller
      try {
        const stats = await getCacheGroupStats(id, controller.signal)
        if (active && !controller.signal.aborted)
          states.value[id] = { stats }
      }
      catch {
        if (active && !controller.signal.aborted)
          states.value[id] = { error: true }
      }
      finally {
        if (statsController === controller)
          statsController = undefined
        busy.value = false
      }
    }

    async function clear(id?: GroupId) {
      if (busy.value)
        return
      busy.value = true
      const group = groups.find(item => item.id === id)
      const targetStats = id ? states.value[id]?.stats : incomplete.value ? undefined : total.value
      const scope = targetStats
        ? `${targetStats.itemCount} 条、约 ${size(targetStats.estimatedSize)} 的`
        : ''
      try {
        const confirmed = await modal.confirm({
          title: group ? `清除${group.label}` : '清除全部缓存',
          keepPreviousVisible: true,
          content: `将清除${scope}${group?.label ?? '全部缓存'}。后续使用时会重新下载或生成。`,
          confirmText: '清除缓存',
          confirmColor: 'error',
          confirmOnEnter: false,
          cancelText: '取消',
        })
        if (!confirmed)
          return
        feedback.value = ''
        try {
          if (id) {
            await clearCacheGroup(id)
            failed.value = false
            feedback.value = `${group?.label}已清除`
          }
          else {
            const results = await clearAllCacheGroups()
            const failedGroups = results
              .filter(result => result.status === 'rejected')
              .map(result => CACHE_GROUP_INFO[result.id].label)
            failed.value = failedGroups.length > 0
            feedback.value = failedGroups.length === results.length
              ? '全部缓存清除失败，请重试。'
              : failedGroups.length
                ? `以下缓存清除失败：${failedGroups.join('、')}。请重试。`
                : '全部缓存已清除'
          }
        }
        catch {
          failed.value = true
          feedback.value = group ? `${group.label}清除失败，请重试。` : '清除缓存失败，请重试。'
        }
        if (active)
          await loadAll()
      }
      finally { busy.value = false }
    }

    onMounted(refresh)
    onBeforeUnmount(() => {
      active = false
      statsController?.abort()
    })
    return () => (
      <div class="flex flex-col gap-7" data-cache-preferences>
        <section aria-label="缓存概览">
          <h3 class="ui-text-muted mb-2 px-3 text-xs font-medium">缓存概览</h3>
          <div class="divide-base-content/6 divide-y rounded-xl bg-[color-mix(in_oklab,var(--ui-field-surface)_50%,var(--ui-surface-bg,var(--color-base-100)))] px-3 sm:rounded-lg">
            <div class="flex min-h-13 flex-wrap items-center justify-between gap-4 py-2.5">
              <div class="text-base-content min-w-0 flex-1 text-sm">
                <div>
                  估算总大小
                  {incomplete.value && !loading.value ? '（部分）' : ''}
                </div>
                <div class="ui-text-muted mt-1 text-xs">{loading.value ? '正在统计…' : `${size(total.value.estimatedSize)} · ${total.value.itemCount} 条`}</div>
              </div>
              <div class="flex flex-wrap gap-2">
                <Button size="sm" variant="ghost" shape="circle" disabled={busy.value} onClick={refresh} aria-label="刷新" title="刷新">
                  <Icon size="sm" name={I.RESTART} aria-hidden="true" />
                </Button>
                <Button size="sm" color="error" variant="outline" disabled={busy.value} onClick={() => clear()}>全部清除</Button>
              </div>
            </div>
          </div>
          {feedback.value && <p role={failed.value ? 'alert' : 'status'} class={[failed.value ? 'text-error' : 'ui-text-muted', 'mt-2 px-3 text-sm']}>{feedback.value}</p>}
        </section>
        <section aria-label="缓存分类">
          <h3 class="ui-text-muted mb-2 px-3 text-xs font-medium">缓存分类</h3>
          <div class="divide-base-content/6 divide-y rounded-xl bg-[color-mix(in_oklab,var(--ui-field-surface)_50%,var(--ui-surface-bg,var(--color-base-100)))] px-3 sm:rounded-lg">
            {groups.map((group) => {
              const state = states.value[group.id]
              return (
                <div key={group.id} class="flex min-h-13 flex-wrap items-center justify-between gap-4 py-2.5">
                  <div class="text-base-content min-w-0 flex-1 text-sm">
                    <div>{group.label}</div>
                    <div class="ui-text-muted mt-1 text-xs">{group.description}</div>
                    {loading.value
                      ? <div class="ui-text-muted mt-1 text-xs">正在统计…</div>
                      : state?.error
                        ? <div role="alert" class="text-error mt-1 text-xs">统计失败</div>
                        : (
                            <div class="ui-text-muted mt-1 text-xs">
                              {`约 ${size(state?.stats?.estimatedSize ?? 0)} · ${state?.stats?.itemCount ?? 0} 条`}
                            </div>
                          )}
                  </div>
                  <div class="flex gap-2">
                    {state?.error && !loading.value && <Button size="sm" variant="ghost" disabled={busy.value} onClick={() => retry(group.id)} aria-label={`重试${group.label}统计`}>重试</Button>}
                    <Button size="sm" variant="ghost" disabled={busy.value} onClick={() => clear(group.id)} aria-label={`清除${group.label}`}>清除</Button>
                  </div>
                </div>
              )
            })}
          </div>
        </section>
      </div>
    )
  },
})

export default CachePreferences
