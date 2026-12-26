import { Button, Dialog, NavigationStack } from '@115master/ui'
import { useMediaQuery } from '@vueuse/core'
import { computed, defineComponent, provide, shallowRef } from 'vue'
import { I, Icon } from '@/icons'
import {
  closeLibraryScopeSubpage,
  closePreferencesDialog,
  resetPreferencesDialog,
  selectPreferenceSection,
  useLibraryScopeSubpage,
  usePreferencesDialogState,
} from './dialog'
import PreferencesContent from './PreferencesContent'
import { PreferencesSearchTargetKey } from './searchTarget'
import { parentPreferenceSection, preferenceSectionLabel } from './sections'

export const PreferencesDialog = defineComponent({
  name: 'PreferencesDialog',

  setup() {
    const state = usePreferencesDialogState()
    const desktop = useMediaQuery('(min-width: 640px)')
    const headerSearchElement = shallowRef<HTMLElement | null>(null)
    const scopeSubpage = useLibraryScopeSubpage()
    const isShortcuts = computed(() => state.section.value?.[0] === 'player' && state.section.value[1] === 'shortcuts')
    const inScopeSubpage = computed(() => state.section.value?.[0] === 'library' && scopeSubpage.value)
    provide(PreferencesSearchTargetKey, computed(() => desktop.value && isShortcuts.value ? headerSearchElement.value : null))
    const title = computed(() => {
      if (desktop.value || state.section.value === null)
        return '偏好设置'
      if (inScopeSubpage.value)
        return '扫描范围'
      return preferenceSectionLabel(state.section.value)
    })
    const parent = computed(() => state.section.value === null
      ? null
      : parentPreferenceSection(state.section.value))
    const canGoBack = computed(() => !desktop.value && state.section.value !== null)
    const backLabel = computed(() => inScopeSubpage.value
      ? '返回影库'
      : `返回${parent.value === null ? '偏好设置' : preferenceSectionLabel(parent.value)}`)
    const pageKey = computed(() => desktop.value
      ? 'desktop'
      : (state.section.value?.join('/') ?? 'root'))
    const depth = computed(() => desktop.value ? 0 : (state.section.value?.length ?? 0) + (inScopeSubpage.value ? 1 : 0))

    function goBack() {
      if (inScopeSubpage.value)
        closeLibraryScopeSubpage()
      else
        selectPreferenceSection(parent.value)
    }

    function update(value: boolean) {
      if (!value)
        closePreferencesDialog()
    }

    function closed() {
      if (state.visible.value)
        return
      resetPreferencesDialog()
    }

    const navigation = () => (
      <NavigationStack
        immersive={!desktop.value}
        edgeFade={!desktop.value && !isShortcuts.value}
        showHeader={!desktop.value}
        title={title.value}
        pageKey={pageKey.value}
        depth={depth.value}
        canGoBack={canGoBack.value}
        backLabel={backLabel.value}
        closeLabel="关闭偏好设置"
        onBack={goBack}
        onDismiss={closePreferencesDialog}
      >
        <div class="relative flex min-h-0 flex-1 flex-col sm:h-full">
          <PreferencesContent
            section={state.section.value}
            onUpdate:section={selectPreferenceSection}
            onLoggedOut={closePreferencesDialog}
            v-slots={desktop.value
              ? {
                  sidebarHeader: () => (
                    <h2 class="text-base-content flex h-12 shrink-0 items-center px-6 text-base font-semibold">偏好设置</h2>
                  ),
                  header: () => (
                    <header class="relative flex h-16 shrink-0 items-center justify-end gap-4 px-6">
                      {isShortcuts.value && <div ref={headerSearchElement} class="min-w-0 flex-1" />}
                      <Button
                        variant="ghost"
                        shape="circle"
                        size="sm"
                        aria-label="关闭偏好设置"
                        onClick={closePreferencesDialog}
                      >
                        <Icon name={I.CLOSE} class="size-5" aria-hidden="true" />
                      </Button>
                    </header>
                  ),
                }
              : {}}
          />
        </div>
      </NavigationStack>
    )

    return () => (
      <Dialog
        class="app-preferences-dialog"
        open={state.visible.value}
        label={title.value}
        size="lg"
        inset={false}
        closeOnEscape={!inScopeSubpage.value}
        onKeydown={(event: KeyboardEvent) => {
          if (event.key === 'Escape' && inScopeSubpage.value) {
            event.preventDefault()
            closeLibraryScopeSubpage()
          }
        }}
        onUpdate:open={update}
        onClosed={closed}
      >
        {navigation}
      </Dialog>
    )
  },
})
