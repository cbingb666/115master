import { Dialog, NavigationStack } from '@115master/ui'
import { useMediaQuery } from '@vueuse/core'
import { computed, defineComponent } from 'vue'
import {
  closePreferencesDialog,
  resetPreferencesDialog,
  selectPreferenceSection,
  usePreferencesDialogState,
} from './dialog'
import PreferencesContent, { PREFERENCE_SECTIONS } from './PreferencesContent'

export const PreferencesDialog = defineComponent({
  name: 'PreferencesDialog',

  setup() {
    const state = usePreferencesDialogState()
    const desktop = useMediaQuery('(min-width: 640px)')
    const title = computed(() => {
      if (desktop.value || state.section.value === null)
        return '偏好设置'
      return PREFERENCE_SECTIONS.find(item => item.id === state.section.value)?.label ?? '偏好设置'
    })
    const canGoBack = computed(() => !desktop.value && state.section.value !== null)
    const pageKey = computed(() => desktop.value ? 'desktop' : (state.section.value ?? 'root'))
    const depth = computed(() => !desktop.value && state.section.value !== null ? 1 : 0)

    function update(value: boolean) {
      state.visible.value = value
    }

    function closed() {
      if (state.visible.value)
        return
      resetPreferencesDialog()
    }

    const navigation = () => (
      <NavigationStack
        title={title.value}
        pageKey={pageKey.value}
        depth={depth.value}
        canGoBack={canGoBack.value}
        backLabel="返回偏好设置"
        closeLabel="关闭偏好设置"
        onBack={() => selectPreferenceSection(null)}
        onDismiss={closePreferencesDialog}
      >
        <PreferencesContent
          section={state.section.value}
          onUpdate:section={selectPreferenceSection}
          onLoggedOut={closePreferencesDialog}
        />
      </NavigationStack>
    )

    return () => (
      <Dialog
        class="app-preferences-dialog"
        open={state.visible.value}
        label={title.value}
        size="lg"
        onUpdate:open={update}
        onClosed={closed}
      >
        {navigation}
      </Dialog>
    )
  },
})
