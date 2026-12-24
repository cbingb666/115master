import { defineComponent } from 'vue'
import GlobalSearchOverlay from './GlobalSearchOverlay'

export default defineComponent({
  name: 'GlobalSearchDialog',
  setup() {
    return () => <GlobalSearchOverlay />
  },
})
