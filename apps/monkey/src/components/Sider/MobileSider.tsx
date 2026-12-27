import type { SlotsType } from 'vue'
import { Button, Drawer, Pill, scrollbar } from '@115master/ui'
import { useMediaQuery } from '@vueuse/core'
import { computed, defineComponent, inject, provide, ref, Teleport, watch } from 'vue'
import { useRoute } from 'vue-router'
import { galleryHeader } from '@/app/galleryHeader'
import { useAppCompact } from '@/hooks/useAppCompact'
import { I, Icon } from '@/icons'
import { siderDrawerCloseKey } from './drawerClose'
import { mobileNavigationKey } from './mobileNavigation'
import SiderFooter from './SiderFooter'

const MobileSider = defineComponent({
  name: 'MobileSider',
  slots: Object as SlotsType<{
    default: () => void
    left: () => void
    right: () => void
  }>,
  setup(_, { slots }) {
    const isOpen = inject(mobileNavigationKey, ref(false))
    const waiters: Array<() => void> = []
    const open = () => isOpen.value = true
    const close = () => isOpen.value = false

    function prepare() {
      if (!isOpen.value)
        return Promise.resolve()

      return new Promise<void>((resolve) => {
        waiters.push(resolve)
        close()
      })
    }
    provide(siderDrawerCloseKey, prepare)

    function closed() {
      waiters.splice(0).forEach(resolve => resolve())
    }

    const route = useRoute()
    const library = computed(() => route.name === 'library' || route.name === 'library-film')
    const hideTrigger = computed(() => route.name === 'library-film'
      || (route.name === 'library' && (typeof route.query.q === 'string' && route.query.q.trim() !== '')))
    watch(() => route.fullPath, close)
    const compact = useAppCompact()
    const collapsed = useMediaQuery('(width < 56rem), ((pointer: coarse) and (height <= 30rem))')
    watch(collapsed, (value) => {
      if (!value)
        close()
    })

    return () => (
      <>
        <Teleport to={galleryHeader.value?.sider ?? 'body'} disabled={!galleryHeader.value?.sider}>
          <Pill
            v-show={!hideTrigger.value}
            data-app-library-mobile-nav={library.value ? '' : undefined}
            as="div"
            data-app-mobile-sider-trigger=""
            variant="floating"
            size="lg"
            class={galleryHeader.value?.sider ? 'contents!' : 'ui-z-fab app-sider-collapsed:inline-flex app-compact:top-auto app-compact:right-[max(1rem,env(safe-area-inset-right))] app-compact:bottom-[calc(5rem+env(safe-area-inset-bottom))] app-compact:left-auto fixed top-2 left-2 hidden p-0'}
          >
            <Button
              variant="ghost"
              size="lg"
              shape="circle"
              class={(library.value || galleryHeader.value?.sider) && 'size-11'}
              aria-label="打开菜单"
              data-ui-mobile-sider-trigger
              onClick={open}
            >
              <Icon name={I.MENU} class="text-xl" />
            </Button>
          </Pill>
        </Teleport>

        <Drawer
          open={isOpen.value}
          label="导航菜单"
          placement={compact.value && !library.value ? 'bottom' : 'start'}
          size="lg"
          class="app-sider-collapsed:open:flex hidden"
          style={{ '--ui-drawer-size': compact.value && !library.value ? 'min(80dvh, 44rem)' : '18rem' }}
          onUpdate:open={value => isOpen.value = value}
          onClosed={closed}
        >
          <div
            data-ui-mobile-sider
            class={[
              ...scrollbar(),
              'flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-y-none px-3 pb-3',
            ]}
          >
            {slots.default?.()}
            <div class="mt-auto flex flex-col gap-4">
              {slots.left?.()}
              <SiderFooter beforeOpen={prepare} />
            </div>
          </div>
        </Drawer>
      </>
    )
  },
})

export default MobileSider
