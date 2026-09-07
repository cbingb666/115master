import { Dialog, NavigationStack } from '@115master/ui'
import { useMediaQuery } from '@vueuse/core'
import { computed, defineComponent } from 'vue'
import {
  closePreferencesDialog,
  resetPreferencesDialog,
  selectPreferenceSection,
  usePreferencesDialogState,
} from './dialog'
import PreferencesContent from './PreferencesContent'
import { parentPreferenceSection, preferenceSectionLabel } from './sections'

export const PreferencesDialog = defineComponent({
  name: 'PreferencesDialog',

  setup() {
    const state = usePreferencesDialogState()
    const desktop = useMediaQuery('(min-width: 640px)')
    const title = computed(() => {
      if (desktop.value || state.section.value === null)
        return '偏好设置'
      return preferenceSectionLabel(state.section.value)
    })
    const parent = computed(() => state.section.value === null
      ? null
      : parentPreferenceSection(state.section.value))
    const canGoBack = computed(() => !desktop.value && state.section.value !== null)
    const backLabel = computed(() => `返回${parent.value === null ? '偏好设置' : preferenceSectionLabel(parent.value)}`)
    const pageKey = computed(() => desktop.value ? 'desktop' : (state.section.value?.join('/') ?? 'root'))
    const depth = computed(() => desktop.value ? 0 : (state.section.value?.length ?? 0))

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
        immersive
        title={title.value}
        pageKey={pageKey.value}
        depth={depth.value}
        canGoBack={canGoBack.value}
        backLabel={backLabel.value}
        closeLabel="关闭偏好设置"
        onBack={() => selectPreferenceSection(parent.value)}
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
        inset={false}
        onUpdate:open={update}
        onClosed={closed}
      >
        {navigation}
      </Dialog>
    )
  },
})
