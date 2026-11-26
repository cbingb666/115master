import { createModalService, installOverlayScrollbars, ModalHost, PopupHost } from '@115master/ui'
import addonA11y from '@storybook/addon-a11y'
import addonDocs from '@storybook/addon-docs'
import addonVitest from '@storybook/addon-vitest'
import { definePreview } from '@storybook/vue3-vite'
import { computed } from 'vue'
import '@115master/ui/styles.css'

if (typeof document !== 'undefined') {
  const stopOverlayScrollbars = installOverlayScrollbars(document)
  import.meta.hot?.dispose(stopOverlayScrollbars)
}

const preview = definePreview({
  addons: [
    addonDocs(),
    addonA11y(),
    addonVitest(),
  ],
  parameters: {
    layout: 'fullscreen',
    backgrounds: {
      disable: true,
    },
    a11y: {
      test: 'error',
    },
  },
  globalTypes: {
    theme: {
      name: 'Theme',
      description: 'UI 基础主题',
      toolbar: {
        icon: 'circlehollow',
        items: [
          { value: 'light', title: 'Light', icon: 'sun' },
          { value: 'dark', title: 'Dark', icon: 'moon' },
        ],
        dynamicTitle: true,
      },
    },
  },
  initialGlobals: {
    theme: 'light',
  },
  decorators: [
    (story, context) => ({
      components: { ModalHost, PopupHost, story },
      setup() {
        const theme = computed(() => context.globals.theme === 'dark' ? 'dark' : 'light')
        const parameters = context.parameters as { modalHost?: boolean, popupHost?: boolean }
        const hosted = parameters.modalHost !== false
        const popupHosted = parameters.popupHost !== false
        const modal = createModalService({
          messages: {
            confirm: 'Confirm',
            cancel: 'Cancel',
            inputLabel: 'Value',
            requiredError: 'A value is required.',
          },
          onError: error => console.error(error),
        })
        return { hosted, modal, popupHosted, theme }
      },
      template: `
        <div :data-theme="theme" data-ui-storybook-root>
          <PopupHost v-if="popupHosted">
            <ModalHost v-if="hosted" :service="modal"><story /></ModalHost>
            <story v-else />
          </PopupHost>
          <ModalHost v-else-if="hosted" :service="modal"><story /></ModalHost>
          <story v-else />
        </div>
      `,
    }),
  ],
})

export default preview
