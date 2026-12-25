import type { SlotsType } from 'vue'
import type { MenuItem } from './Menu.types'
import { getActivePinia } from 'pinia'
import { computed, defineComponent } from 'vue'
import { RouterLink, useRoute } from 'vue-router'
import { Icon } from '@/icons'
import { useMediaLibraryStore } from '@/mediaLibrary'
import { FILE_MENU_CONFIG, LIBRARY_MENU_CONFIG } from './config'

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
        return undefined
      const snapshot = store.snapshot
      if (!snapshot.enabled)
        return undefined
      const scanning = scanPercentLabel(snapshot, store.percent)
      if (scanning)
        return { text: scanning, tone: 'scanning' as const }
      const pending = snapshot.counts.unmatched + snapshot.counts.failed
      return pending > 0 ? { text: String(pending), tone: 'pending' as const } : undefined
    })

    function isActive(menu: MenuItem) {
      if (menu.id === 'files' && props.personalLocationActive)
        return false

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

      if (typeof menu.to === 'string')
        return route.path === menu.to || route.path.startsWith(`${menu.to}/`)

      return false
    }

    function renderLink(menu: MenuItem) {
      const active = isActive(menu)
      const badge = menu.id === 'library' ? libraryBadge.value : undefined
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
            {badge && (
              <span
                class={[
                  'ml-auto rounded-full px-1.5 py-0.5 text-xs leading-none font-semibold tabular-nums',
                  badge.tone === 'pending'
                    ? 'bg-warning/15 text-warning'
                    : 'bg-primary/10 text-primary',
                ]}
                data-app-menu-library-badge=""
                data-badge-tone={badge.tone}
              >
                {badge.text}
              </span>
            )}
          </RouterLink>
        </li>
      )
    }

    return () => (
      <>
        <nav aria-label="文件与播放">
          <ul class="flex w-full flex-col gap-0.5">
            {FILE_MENU_CONFIG.map(renderLink)}
          </ul>
        </nav>
        <div class="border-base-content/10 my-2 border-t" aria-hidden="true" />
        <nav aria-label="影库">
          <ul class="flex w-full flex-col gap-0.5">
            {LIBRARY_MENU_CONFIG.map(renderLink)}
          </ul>
        </nav>
      </>
    )
  },
})

export default Menu
