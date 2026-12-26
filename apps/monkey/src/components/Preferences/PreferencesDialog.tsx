import type { PreferenceSection } from './sections'
import { Button, Dialog, NavigationStack } from '@115master/ui'
import { useMediaQuery } from '@vueuse/core'
import { computed, defineComponent, nextTick, provide, shallowRef, watch } from 'vue'
import { I, Icon } from '@/icons'
import {
  backFromLibrarySources,
  closeLibraryScopeSubpage,
  closePreferencesDialog,
  openLibrarySources,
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
    const stack = shallowRef<InstanceType<typeof NavigationStack> | null>(null)
    const inSources = computed(() => state.section.value?.[0] === 'library' && state.section.value[1] === 'sources')
    const scopeSubpage = useLibraryScopeSubpage()
    const isShortcuts = computed(() => state.section.value?.[0] === 'shortcuts')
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
    const depth = computed(() => desktop.value ? 0 : (isShortcuts.value ? 1 : state.section.value?.length ?? 0) + (inScopeSubpage.value ? 1 : 0))

    function scrollPane(element: Element) {
      return element.closest<HTMLElement>(desktop.value ? '[data-preferences-scroll-pane]' : '.ui-navigation-stack__content')
    }

    function openSources(event: MouseEvent) {
      const row = event.currentTarget as HTMLButtonElement
      openLibrarySources(scrollPane(row)?.scrollTop ?? 0)
    }

    watch(inSources, async (open) => {
      if (!open)
        return
      await nextTick()
      if (!inSources.value)
        return
      const page = stack.value?.$el.querySelector('[data-preferences-sources]') as HTMLElement | null | undefined
      if (page) {
        const pane = scrollPane(page)
        if (pane)
          pane.scrollTop = 0
        page.focus({ preventScroll: true })
      }
    })

    async function returnToLibrary() {
      const scrollTop = backFromLibrarySources()
      await nextTick()
      if (!state.visible.value || state.section.value?.[0] !== 'library' || state.section.value.length !== 1)
        return
      const row = stack.value?.$el.querySelector('[data-action="pref-goto-sources"]') as HTMLButtonElement | null | undefined
      if (row) {
        const pane = scrollPane(row)
        if (pane)
          pane.scrollTop = scrollTop ?? 0
        row.focus({ preventScroll: scrollTop !== undefined })
      }
    }

    function pickSection(section: PreferenceSection) {
      if (inSources.value && section[0] === 'library' && section.length === 1)
        void returnToLibrary()
      else
        selectPreferenceSection(section)
    }

    function goBack() {
      if (inScopeSubpage.value)
        closeLibraryScopeSubpage()
      else if (inSources.value)
        void returnToLibrary()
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
        ref={stack}
        immersive={!desktop.value}
        contentLayout={isShortcuts.value ? 'page' : 'scroll'}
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
            onUpdate:section={pickSection}
            onOpenLibrarySources={openSources}
            onLoggedOut={closePreferencesDialog}
            v-slots={desktop.value
              ? {
                  sidebarHeader: () => (
                    <h2 class="text-base-content flex h-12 shrink-0 items-center px-6 text-base font-semibold">偏好设置</h2>
                  ),
                  header: () => (
                    <header class="relative flex h-16 shrink-0 items-center gap-3 px-6">
                      {state.section.value?.[0] === 'library' && (
                        <div class="flex min-w-0 items-center gap-2">
                          {inSources.value && (
                            <>
                              <Button
                                size="sm"
                                variant="ghost"
                                color="primary"
                                aria-label="返回影库"
                                onClick={returnToLibrary}
                              >
                                <Icon name={I.CHEVRON_LEFT} size="xs" aria-hidden="true" />
                                影库
                              </Button>
                              <span class="ui-text-muted" aria-hidden="true">/</span>
                            </>
                          )}
                          <h2 class="text-base font-semibold">{inSources.value ? '影片来源' : '影库'}</h2>
                        </div>
                      )}
                      {isShortcuts.value && <div ref={headerSearchElement} class="min-w-0 flex-1" />}
                      <Button
                        variant="ghost"
                        shape="circle"
                        size="sm"
                        class="ml-auto shrink-0"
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
        class={['app-preferences-dialog', isShortcuts.value && 'app-preferences-dialog--shortcuts']}
        open={state.visible.value}
        label={title.value}
        size="lg"
        inset={false}
        closeOnEscape={!inScopeSubpage.value && !inSources.value}
        onKeydown={(event: KeyboardEvent) => {
          if (event.key === 'Escape' && (inScopeSubpage.value || inSources.value)) {
            event.preventDefault()
            goBack()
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
