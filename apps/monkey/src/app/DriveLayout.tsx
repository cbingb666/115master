import type { Share } from '@115master/drive115'
import type { InjectionKey, ShallowRef } from 'vue'
import type { TransferView } from '@/transfers/useTransferEntry'
import { defineComponent, inject, provide, shallowRef, watchEffect } from 'vue'
import { RouterView } from 'vue-router'
import { Layout, Sider, SiderContent } from '@/components'
import { useCloudDownloadAction } from '@/hooks/useDriveAction/useCloudDownloadAction'
import { useTransferEntry } from '@/transfers/useTransferEntry'

interface SiderFileActions {
  view: TransferView
  move: (cid: string, items: Share.Entity.FilesItem[]) => void
  addTag: (tagId: string, items: Share.Entity.FilesItem[]) => void
}

const fileActions: InjectionKey<ShallowRef<SiderFileActions | undefined>> = Symbol('siderFileActions')

/** 侧栏常驻；只有当前文件页负责投放操作及其列表更新。 */
export function useSiderFileActions(actions: SiderFileActions, active: () => boolean) {
  const current = inject(fileActions, undefined)
  if (!current)
    return
  watchEffect((cleanup) => {
    if (!active())
      return
    current.value = actions
    cleanup(() => {
      if (current.value === actions)
        current.value = undefined
    })
  }, { flush: 'sync' })
}

export default defineComponent({
  name: 'DriveLayout',
  setup(_, { slots }) {
    const actions = shallowRef<SiderFileActions>()
    provide(fileActions, actions)
    const transfer = useTransferEntry('global', () => actions.value?.view, useCloudDownloadAction().cloudDownload)

    return () => (
      <div class="flex h-full flex-col [--main-content-gutter:calc(var(--spacing)*4)] [--ui-header-gutter:calc(var(--spacing)*2)] [--ui-header-offset:0px]">
        <Layout>
          <Sider>
            <SiderContent
              globalDestination={transfer.preview.value}
              unavailableReason={transfer.destination.value.error}
              onUpload={(_, closed) => transfer.open('upload', closed)}
              onOffline={(_, closed) => transfer.open('offline', closed)}
              onDragMove={(cid, items) => actions.value?.move(cid, items)}
              onDragTag={(tagId, items) => actions.value?.addTag(tagId, items)}
            />
          </Sider>
          {slots.default?.() ?? <RouterView />}
        </Layout>
      </div>
    )
  },
})
