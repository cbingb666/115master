import type { CacheLayerId } from '@/utils/cache/cacheManagement'
import { Button, FieldGroup, Loading } from '@115master/ui'
import { format } from '@115master/utils'
import { computed, defineComponent, onBeforeUnmount, onMounted, ref } from 'vue'
import { useAppModal } from '@/app/modal'
import { I, Icon } from '@/icons'
import {
  CACHE_LAYER_INFO,
  clearAllCacheLayers,
  clearCacheLayer,
  getAllCacheLayerStats,
  getCacheLayerStats,
} from '@/utils/cache/cacheManagement'

const layers = (Object.keys(CACHE_LAYER_INFO) as CacheLayerId[]).map(id => ({ id, ...CACHE_LAYER_INFO[id] }))
type LayerId = CacheLayerId
type Stats = Awaited<ReturnType<typeof getCacheLayerStats>>
interface LayerState { stats?: Stats, error?: boolean }

function size(bytes: number) {
  return bytes === 0 ? '0 KB' : format.fileSize(bytes)
}

const CachePreferences = defineComponent({
  name: 'CachePreferences',
  setup() {
    const modal = useAppModal()
    const states = ref<Partial<Record<LayerId, LayerState>>>({})
    const busy = ref(false)
    const loading = ref(true)
    const feedback = ref('')
    const failed = ref(false)
    let active = true
    let statsController: AbortController | undefined
    const total = computed(() => layers.reduce((sum, layer) => {
      const stats = states.value[layer.id]?.stats
      return { itemCount: sum.itemCount + (stats?.itemCount ?? 0), estimatedSize: sum.estimatedSize + (stats?.estimatedSize ?? 0) }
    }, { itemCount: 0, estimatedSize: 0 }))
    const incomplete = computed(() => layers.some(layer => !states.value[layer.id]?.stats))

    async function loadAll() {
      statsController?.abort()
      const controller = new AbortController()
      statsController = controller
      loading.value = true
      try {
        const results = await getAllCacheLayerStats(controller.signal)
        if (!active || controller.signal.aborted)
          return
        layers.forEach((layer) => {
          const result = results.find(item => item.id === layer.id)
          states.value[layer.id] = result?.status === 'fulfilled' ? { stats: result.value } : { error: true }
        })
      }
      catch {
        if (!active || controller.signal.aborted)
          return
        layers.forEach(layer => states.value[layer.id] = { error: true })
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

    async function retry(id: LayerId) {
      if (busy.value)
        return
      busy.value = true
      statsController?.abort()
      const controller = new AbortController()
      statsController = controller
      try {
        const stats = await getCacheLayerStats(id, controller.signal)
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

    async function clear(id?: LayerId) {
      if (busy.value)
        return
      busy.value = true
      const layer = layers.find(item => item.id === id)
      const targetStats = id ? states.value[id]?.stats : incomplete.value ? undefined : total.value
      const scope = targetStats
        ? `${targetStats.itemCount} 条、约 ${size(targetStats.estimatedSize)} 的`
        : ''
      try {
        const confirmed = await modal.confirm({
          title: layer ? `清除${layer.label}` : '清除全部缓存',
          keepPreviousVisible: true,
          content: `将清除${scope}${layer?.label ?? '全部缓存'}。后续使用时会重新下载或生成。`,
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
            await clearCacheLayer(id)
            failed.value = false
            feedback.value = `${layer?.label}已清除`
          }
          else {
            const results = await clearAllCacheLayers()
            const failedLayers = results
              .filter(result => result.status === 'rejected')
              .map(result => CACHE_LAYER_INFO[result.id].label)
            failed.value = failedLayers.length > 0
            feedback.value = failedLayers.length === results.length
              ? '全部缓存清除失败，请重试。'
              : failedLayers.length
                ? `以下缓存清除失败：${failedLayers.join('、')}。请重试。`
                : '全部缓存已清除'
          }
        }
        catch {
          failed.value = true
          feedback.value = layer ? `${layer.label}清除失败，请重试。` : '清除缓存失败，请重试。'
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
        <FieldGroup title="缓存概览" label="缓存概览">
          {{
            default: () => (
              <div class="flex min-h-13 flex-wrap items-center justify-between gap-4 py-2.5">
                <div class="text-base-content min-w-0 flex-1 text-sm">
                  <div>
                    估算总大小
                    {incomplete.value && !loading.value ? '（部分）' : ''}
                  </div>
                  {loading.value
                    ? <div class="mt-1 flex"><Loading variant="text" size="xs" label="正在统计…" /></div>
                    : <div class="ui-text-muted mt-1 text-xs">{`${size(total.value.estimatedSize)} ${total.value.itemCount} 条`}</div>}
                </div>
                <div class="flex flex-wrap gap-2">
                  <Button size="sm" variant="ghost" shape="circle" disabled={busy.value} onClick={refresh} aria-label="刷新" title="刷新">
                    <Icon size="sm" name={I.RESTART} aria-hidden="true" />
                  </Button>
                  <Button size="sm" color="error" variant="outline" disabled={busy.value} onClick={() => clear()}>全部清除</Button>
                </div>
              </div>
            ),
            footer: () => feedback.value && (
              <p role={failed.value ? 'alert' : 'status'} class={[failed.value ? 'text-error' : 'ui-text-muted', 'mt-2 px-3 text-sm']}>
                {feedback.value}
              </p>
            ),
          }}
        </FieldGroup>
        <FieldGroup title="缓存分类" label="缓存分类">
          {layers.map((layer) => {
            const state = states.value[layer.id]
            return (
              <div key={layer.id} class="flex min-h-13 flex-wrap items-center justify-between gap-4 py-2.5">
                <div class="text-base-content min-w-0 flex-1 text-sm">
                  <div>{layer.label}</div>
                  <div class="ui-text-muted mt-1 text-xs">{layer.description}</div>
                  {loading.value
                    ? <div class="mt-1 flex"><Loading variant="text" size="xs" label="正在统计…" announce={false} /></div>
                    : state?.error
                      ? <div role="alert" class="text-error mt-1 text-xs">统计失败</div>
                      : (
                          <div class="ui-text-muted mt-1 text-xs">
                            {`约 ${size(state?.stats?.estimatedSize ?? 0)} ${state?.stats?.itemCount ?? 0} 条`}
                          </div>
                        )}
                </div>
                <div class="flex gap-2">
                  {state?.error && !loading.value && <Button size="sm" variant="ghost" disabled={busy.value} onClick={() => retry(layer.id)} aria-label={`重试${layer.label}统计`}>重试</Button>}
                  <Button size="sm" variant="ghost" disabled={busy.value} onClick={() => clear(layer.id)} aria-label={`清除${layer.label}`}>清除</Button>
                </div>
              </div>
            )
          })}
        </FieldGroup>
      </div>
    )
  },
})

export default CachePreferences
