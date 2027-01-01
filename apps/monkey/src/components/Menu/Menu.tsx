import type { SlotsType } from 'vue'
import type { MenuItem } from './Menu.types'
import { issueCounts } from '@115master/media-library'
import { getActivePinia } from 'pinia'
import { computed, defineComponent } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import { Icon } from '@/icons'
import { useMediaLibraryStore } from '@/mediaLibrary'
import { libraryVisitHistory } from '@/pages/library/visitHistory'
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
    const libraryHistory = libraryVisitHistory(useRouter())
    const mediaLibrary = getActivePinia() ? useMediaLibraryStore() : undefined

    const libraryBadge = computed(() => {
      const store = mediaLibrary
      if (!store)
        return undefined
      const snapshot = store.snapshot
      if (!snapshot.enabled)
        return undefined
      const scanning = scanPercentLabel(snapshot, store.percent)
      if (scanning) {
        const ariaLabel = scanning === '扫描中' ? '扫描中' : `扫描中 ${scanning}`
        return { text: scanning, tone: 'scanning' as const, ariaLabel, title: `影库${ariaLabel}` }
      }
      const pending = issueCounts(snapshot.counts).total
      if (pending <= 0)
        return undefined
      const label = `${pending} 项待处理`
      return {
        text: label,
        tone: 'pending' as const,
        ariaLabel: label,
        title: `影库有 ${pending} 项待处理，点击查看匹配记录`,
      }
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
      const pending = badge?.tone === 'pending' ? badge : undefined
      const target = menu.id === 'library'
        ? (libraryHistory?.sidebarTarget(false) ?? menu.to)
        : menu.to
      return (
        <li
          key={menu.id}
          class={[
            'relative flex items-center rounded-lg',
            active ? 'bg-primary/10 hover:bg-primary/15 text-primary font-medium' : 'hover:bg-base-content/5',
          ]}
        >
          <RouterLink
            class={[
              'flex h-11 w-full items-center gap-2.5 rounded-lg px-3 text-sm sm:h-9 [@media(pointer:coarse)]:h-11',
              pending && 'min-w-0 flex-1 after:absolute after:inset-0',
            ]}
            activeClass=""
            exactActiveClass=""
            ariaCurrentValue="false"
            aria-current={active ? 'page' : undefined}
            to={target}
          >
            <Icon
              size="custom"
              class={['size-5 shrink-0', active ? 'text-primary' : 'ui-text-muted', menu.iconColor]}
              name={menu.icon}
              aria-hidden="true"
            />
            {menu.name}
            {badge?.tone === 'scanning' && (
              <span
                class="bg-primary/10 text-primary ml-auto rounded-full px-1.5 py-0.5 text-xs leading-none font-semibold tabular-nums"
                data-app-menu-library-badge=""
                data-badge-tone={badge.tone}
                aria-label={badge.ariaLabel}
                title={badge.title}
              >
                {badge.text}
              </span>
            )}
          </RouterLink>
          {pending && (
            <RouterLink
              class={['relative mr-3 inline-flex min-h-6 shrink-0 items-center rounded-full px-2 text-xs leading-none tabular-nums [@media(pointer:coarse)]:min-h-11', active ? 'ui-text-muted hover:text-primary' : 'bg-warning/15 text-warning ring-warning/30 font-semibold ring-1']}
              activeClass=""
              exactActiveClass=""
              ariaCurrentValue="false"
              aria-label={`${pending.ariaLabel}，查看匹配记录`}
              title={pending.title}
              to={libraryHistory?.sidebarTarget(true) ?? { path: '/library', query: { panel: 'results', panelTab: 'issues' } }}
              data-app-menu-library-badge=""
              data-badge-tone={pending.tone}
            >
              {active ? '待处理' : pending.text}
            </RouterLink>
          )}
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
