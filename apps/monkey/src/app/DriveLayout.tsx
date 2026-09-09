import type { Share } from '@115master/drive115'
import type { InjectionKey, ShallowRef } from 'vue'
import { defineComponent, inject, onScopeDispose, provide, shallowRef } from 'vue'
import { RouterView } from 'vue-router'
import { Layout, Sider, SiderContent } from '@/components'

type DragMove = (cid: string, items: Share.Entity.FilesItem[]) => void

const dragMove: InjectionKey<ShallowRef<DragMove | undefined>> = Symbol('siderDragMove')

/** 侧栏常驻；文件页负责移动后的选择状态与列表刷新。 */
export function useSiderDragMove(handler: DragMove) {
  const current = inject(dragMove, undefined)
  if (!current)
    return
  current.value = handler
  onScopeDispose(() => {
    if (current.value === handler)
      current.value = undefined
  })
}

export default defineComponent({
  name: 'DriveLayout',
  setup() {
    const move = shallowRef<DragMove>()
    provide(dragMove, move)

    return () => (
      <div class="flex h-full flex-col [--main-content-gutter:calc(var(--spacing)*4)] [--ui-header-gutter:calc(var(--spacing)*2)] [--ui-header-offset:0px]">
        <Layout class="[--navbar-frosted-glass-height:var(--navbar-height)]">
          <Sider>
            <SiderContent onDragMove={(cid, items) => move.value?.(cid, items)} />
          </Sider>
          <RouterView />
        </Layout>
      </div>
    )
  },
})
