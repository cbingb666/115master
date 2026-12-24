import type { SlotsType } from 'vue'
import type { MenuItem } from './Menu.types'
import { getActivePinia } from 'pinia'
import { computed, defineComponent } from 'vue'
import { RouterLink, useRoute } from 'vue-router'
import { Icon } from '@/icons'
import { useMediaLibraryStore } from '@/mediaLibrary'
import { MENU_CONFIG } from './config'

function scanPercentLabel(snapshot: {
  enabled: boolean
  syncing: boolean
  indexPhase?: string
  progressTotal?: number
  counts: { presentFiles: number, processed: number }
}, percent?: number): string | undefined {
  if (!snapshot.enabled)
    return undefined
  const scanning = snapshot.syncing
    || snapshot.indexPhase === 'scanning_full'
    || snapshot.indexPhase === 'syncing_incremental'
  if (!scanning)
    return undefined
  if (percent !== undefined)
    return `${percent}%`
  const total = snapshot.progressTotal ?? snapshot.counts.presentFiles
  if (total <= 0)
    return '扫描中'
  return `${Math.max(0, Math.min(99, Math.floor((snapshot.counts.processed / total) * 100)))}%`
}

const Menu = defineComponent({
  name: 'Menu',
  props: {
    personalLocationActive: {
      type: Boolean,
      default: false,
    },
  },
  slots: Object as SlotsType<{
    default: () => void
  }>,
  setup: (props) => {
    const route = useRoute()
    const mediaLibrary = getActivePinia() ? useMediaLibraryStore() : undefined

    const libraryBadge = computed(() => {
      const store = mediaLibrary
      if (!store)
        return ''
      const snapshot = store.snapshot
      if (!snapshot.enabled)
        return ''
      const scanning = scanPercentLabel(snapshot, store.percent)
      if (scanning)
        return scanning
      const pending = snapshot.counts.unmatched + snapshot.counts.failed
      return pending > 0 ? String(pending) : ''
    })

    function isActive(menu: MenuItem) {
      if (menu.id === 'files' && props.personalLocationActive)
        return false

      // 优先使用 activeMatch 进行匹配
      if (menu.activeMatch) {
        const { name, params, notParams } = menu.activeMatch
        const matched = route.matched.some(item => item.name === name)
        if (!matched)
          return false
        if (params) {
          return Object.entries(params).every(
            ([key, value]) => Reflect.get(route.params, key) === value,
          )
        }
        if (notParams) {
          return !Object.entries(notParams).some(
            ([key, values]) => values.includes(Reflect.get(route.params, key) as string),
          )
        }
        return true
      }

      // 回退：如果 menu.to 是字符串，按路径前缀匹配
      if (typeof menu.to === 'string') {
        return route.path === menu.to || route.path.startsWith(`${menu.to}/`)
      }

      return false
    }

    return () => (
      <nav aria-label="文件导航">
        <ul class="flex w-full flex-col gap-0.5">
          {MENU_CONFIG.map((menu) => {
            const active = isActive(menu)
            return (
              <li key={menu.id}>
                <RouterLink
                  class={[
                    'flex h-11 w-full items-center gap-2.5 rounded-lg px-3 text-sm sm:h-9 [@media(pointer:coarse)]:h-11',
                    active ? 'bg-primary/10 hover:bg-primary/15 text-primary font-medium' : 'hover:bg-base-content/5',
                  ]}
                  activeClass=""
                  exactActiveClass=""
                  ariaCurrentValue="false"
                  aria-current={active ? 'page' : undefined}
                  to={menu.to}
                >
                  <Icon
                    size="custom"
                    class={['size-5 shrink-0', active ? 'text-primary' : 'ui-text-muted', menu.iconColor]}
                    name={menu.icon}
                    aria-hidden="true"
                  />
                  {menu.name}
                  {menu.id === 'library' && libraryBadge.value && (
                    <span
                      class="bg-base-content/10 ui-text-muted ml-auto rounded-full px-1.5 py-0.5 text-xs leading-none tabular-nums"
                      data-app-menu-library-badge=""
                    >
                      {libraryBadge.value}
                    </span>
                  )}
                </RouterLink>
              </li>
            )
          })}
        </ul>
      </nav>
    )
  },
})

export default Menu
