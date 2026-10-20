import { useTitle } from '@vueuse/core'
import { defineComponent } from 'vue'
import { Main } from '@/components'
import TrashContent from './TrashContent'

const Trash = defineComponent({
  name: 'Trash',
  setup() {
    useTitle('回收站 · 115Master')

    return () => (
      <Main class="relative flex min-h-screen flex-col">
        <TrashContent />
      </Main>
    )
  },
})

export default Trash
