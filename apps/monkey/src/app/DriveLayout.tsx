import type { Share } from '@115master/drive115'
import type { InjectionKey, ShallowRef } from 'vue'
import { getActivePinia } from 'pinia'
import { computed, defineComponent, inject, onBeforeUnmount, provide, ref, shallowRef, watchEffect } from 'vue'
import { RouterView, useRoute } from 'vue-router'
import { Layout, Sider, SiderContent } from '@/components'
import { MediaLibraryPanel } from '@/components/MediaLibrary'
import { mobileNavigationKey } from '@/components/Sider/mobileNavigation'
import { useMediaLibraryStore } from '@/mediaLibrary'
import { libraryUi } from '@/pages/library/state'
import { useLibraryShell } from '@/pages/library/useLibraryShell'
import '@/pages/library/libraryShell.css'
import '@/pages/library/library.css'

interface SiderFileActions {
  move: (cid: string, items: Share.Entity.FilesItem[]) => void
  addTag: (tagId: string, items: Share.Entity.FilesItem[]) => void
}

const fileActions: InjectionKey<ShallowRef<SiderFileActions | undefined>> = Symbol('siderFileActions')

/** 侧栏常驻；只有当前文件页负责投放操作及其列表更新。 */
export function useSiderFileActions(actions: SiderFileActions, active: () => boolean) {
  const current = inject(fileActions, undefined)
  if (!current)
    return
  watchEffect((cleanup) => {
    if (!active())
      return
    current.value = actions
    cleanup(() => {
      if (current.value === actions)
        current.value = undefined
    })
  }, { flush: 'sync' })
}

export default defineComponent({
  name: 'DriveLayout',
  setup(_, { slots }) {
    const actions = shallowRef<SiderFileActions>()
    const route = useRoute()
    const mediaLibrary = getActivePinia() ? useMediaLibraryStore() : undefined
    provide(fileActions, actions)
    provide(mobileNavigationKey, ref(false))
    const libraryRoute = computed(() => route?.name === 'library' || route?.name === 'library-film')
    const immersive = computed(() => (
      libraryRoute.value && libraryUi.immersive
    ))
    const shell = ref<HTMLElement>()
    useLibraryShell(shell, () => libraryRoute.value && !immersive.value)
    watchEffect(() => {
      if (typeof document === 'undefined')
        return
      if (immersive.value)
        document.documentElement.dataset.appImmersive = '1'
      else
        delete document.documentElement.dataset.appImmersive
    })
    onBeforeUnmount(() => {
      if (typeof document !== 'undefined')
        delete document.documentElement.dataset.appImmersive
    })

    return () => (
      <div
        ref={shell}
        data-app-library-shell={libraryRoute.value ? '' : undefined}
        class={[
          'flex h-full flex-col [--main-content-gutter:calc(var(--spacing)*4)] [--ui-header-gutter:calc(var(--spacing)*2)] [--ui-header-offset:0px]',
          mediaLibrary?.panelOpen && 'app-media-library-open',
          immersive.value && 'app-library-immersive',
        ]}
      >
        <Layout>
          <Sider>
            <SiderContent
              onDragMove={(cid, items) => actions.value?.move(cid, items)}
              onDragTag={(tagId, items) => actions.value?.addTag(tagId, items)}
            />
          </Sider>
          {slots.default?.() ?? <RouterView />}
          <MediaLibraryPanel />
        </Layout>
      </div>
    )
  },
})
