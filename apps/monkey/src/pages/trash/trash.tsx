import { useTitle } from '@vueuse/core'
import { defineComponent } from 'vue'
import { Layout, Main, Sider, SiderContent } from '@/components'
import TrashContent from './TrashContent'

const Trash = defineComponent({
  name: 'Trash',
  setup() {
    useTitle('回收站 · 115Master')

    return () => (
      <div class="flex h-full flex-col [--main-content-gutter:calc(var(--spacing)*4)] [--ui-header-gutter:calc(var(--spacing)*2)] [--ui-header-offset:0px]">
        <Layout class="[--navbar-frosted-glass-height:var(--navbar-height)]">
          <Sider>
            <SiderContent />
          </Sider>
          <Main class="relative flex min-h-screen flex-col">
            <TrashContent />
          </Main>
        </Layout>
      </div>
    )
  },
})

export default Trash
