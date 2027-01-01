import type { LibraryPreferenceSection, PreferenceSection } from './sections'
import { Button, Dialog, NavigationStack } from '@115master/ui'
import { useMediaQuery } from '@vueuse/core'
import { computed, defineComponent, nextTick, provide, shallowRef, watch } from 'vue'
import { useNestedScroll } from '@/hooks/useNestedScroll'
import { I, Icon } from '@/icons'
import {
  closePreferencesDialog,
  resetPreferencesDialog,
  selectPreferenceSection,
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
    const inLibrary = computed(() => state.section.value?.[0] === 'library')
    const librarySubpage = computed(() => inLibrary.value && (state.section.value?.length ?? 0) > 1)
    const isShortcuts = computed(() => state.section.value?.[0] === 'shortcuts')
    provide(PreferencesSearchTargetKey, computed(() => desktop.value && isShortcuts.value ? headerSearchElement.value : null))
    const title = computed(() => state.section.value && (!desktop.value || inLibrary.value)
      ? preferenceSectionLabel(state.section.value)
      : '偏好设置')
    const parent = computed(() => state.section.value && parentPreferenceSection(state.section.value))
    const canGoBack = computed(() => desktop.value ? librarySubpage.value : state.section.value !== null)
    const backLabel = computed(() => `返回${parent.value === null ? '偏好设置' : preferenceSectionLabel(parent.value)}`)
    const pageKey = computed(() => desktop.value ? 'desktop' : (state.section.value?.join('/') ?? 'root'))
    const depth = computed(() => desktop.value ? 0 : isShortcuts.value ? 1 : (state.section.value?.length ?? 0))

    interface ReturnPosition {
      scrollTop: number
      selector: string
    }
    const returnPositions = new Map<string, ReturnPosition>()

    function scrollPane(element: Element) {
      return element.closest<HTMLElement>(desktop.value ? '[data-preferences-scroll-pane]' : '.ui-navigation-stack__content')
    }

    useNestedScroll(
      () => inLibrary.value ? Math.min(depth.value, 1) : depth.value,
      () => stack.value?.$el.querySelector('.ui-navigation-stack__content'),
    )

    function openLibraryPage(section: LibraryPreferenceSection, event: MouseEvent) {
      const row = event.currentTarget as HTMLElement
      const selector = row.dataset.action
        ? `[data-action="${row.dataset.action}"]`
        : `[data-pref-link="${section.join('/')}"]`
      returnPositions.set(section.join('/'), { scrollTop: scrollPane(row)?.scrollTop ?? 0, selector })
      selectPreferenceSection(section)
    }

    let focusRequest: string | undefined

    async function focusPage(section: PreferenceSection, position?: ReturnPosition, selector?: string) {
      const key = section.join('/')
      focusRequest = key
      await nextTick()
      if (focusRequest !== key)
        return
      focusRequest = undefined
      if (!state.visible.value || state.section.value?.join('/') !== key)
        return
      const pages = stack.value?.$el.querySelectorAll(`[data-pref-page="${key}"]`) as NodeListOf<HTMLElement> | undefined
      const page = pages?.[pages.length - 1]
      if (!page)
        return
      const pane = scrollPane(page)
      if (pane)
        pane.scrollTop = position?.scrollTop ?? 0
      const targetSelector = position?.selector ?? selector
      const target = targetSelector ? page.querySelector<HTMLElement>(targetSelector) : undefined
      const focus = target ?? page
      focus.focus({ preventScroll: Boolean(position) || !selector })
    }

    watch(state.section, (section, previous) => {
      if (section?.[0] === 'library' && section.join('/') !== previous?.join('/') && focusRequest !== section.join('/'))
        void focusPage(section)
    })

    function pickSection(section: PreferenceSection) {
      if (librarySubpage.value && section[0] === 'library' && section.length === 1) {
        const key = `library/${state.section.value?.[1]}`
        const position = returnPositions.get(key)
        returnPositions.clear()
        selectPreferenceSection(section)
        void focusPage(section, position, `[data-pref-link="${key}"]`)
        return
      }
      returnPositions.clear()
      selectPreferenceSection(section)
    }

    function goBack() {
      const section = state.section.value
      const previous = parent.value
      const key = section?.join('/')
      const position = key ? returnPositions.get(key) : undefined
      if (key)
        returnPositions.delete(key)
      selectPreferenceSection(previous)
      if (section?.[0] === 'library' && previous)
        void focusPage(previous, position ?? undefined, `[data-pref-link="${key}"]`)
    }

    function goBackFromPage(section: LibraryPreferenceSection) {
      if (state.visible.value && state.section.value === section)
        goBack()
    }

    watch(state.visible, (open) => {
      if (!open)
        returnPositions.clear()
      else if (state.section.value?.[0] === 'library')
        void focusPage(state.section.value)
    })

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
        class={inLibrary.value && 'app-library-preferences-stack'}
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
            onOpenLibraryPage={openLibraryPage}
            onBack={goBackFromPage}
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
                          {librarySubpage.value && (
                            <Button
                              size="sm"
                              variant="soft"
                              shape="circle"
                              class="shrink-0"
                              aria-label={backLabel.value}
                              onClick={goBack}
                            >
                              <Icon name={I.CHEVRON_LEFT} size="sm" aria-hidden="true" />
                            </Button>
                          )}
                          <h2 class="m-0 text-base font-semibold">{title.value}</h2>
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
        class={['app-preferences-dialog', isShortcuts.value && 'app-preferences-dialog--shortcuts', inLibrary.value && 'app-preferences-dialog--library']}
        open={state.visible.value}
        label={desktop.value ? '偏好设置' : title.value}
        size="lg"
        inset={false}
        closeOnEscape={!librarySubpage.value}
        onKeydown={(event: KeyboardEvent) => {
          if (event.key === 'Escape' && !event.defaultPrevented && librarySubpage.value) {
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
