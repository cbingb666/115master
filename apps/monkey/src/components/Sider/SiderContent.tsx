import type { Share } from '@115master/drive115'
import type { PropType } from 'vue'
import type { FileDndTargetBindings } from '../FileDnd'
import { Button, scrollbar } from '@115master/ui'
import { format } from '@115master/utils'
import { computed, defineComponent } from 'vue'
import { RouterLink } from 'vue-router'
import LogoWordmark from '@/assets/logo-wordmark-inline.svg?component'
import { Menu } from '@/components/Menu'
import { useDriveAction } from '@/hooks/useDriveAction'
import { I, Icon } from '@/icons'
import { useDriveStore } from '@/store/driveList'
import { useDriveSpaceInfoStore } from '@/store/driveSpaceInfo'
import { useShortcutStore } from '@/store/shortcutList'
import { FileDndTarget } from '../FileDnd'

const SiderContent = defineComponent({
  name: 'SiderContent',
  props: {
    onDragMove: {
      type: Function as PropType<(cid: string, items: Share.Entity.FilesItem[]) => void>,
      default: () => {},
    },
  },
  setup: (props) => {
    const action = useDriveAction()
    const store = useDriveStore()
    const spaceInfo = useDriveSpaceInfoStore()
    const shortcuts = useShortcutStore()

    const percent = computed(() => {
      const allUse = spaceInfo?.state?.data?.space_info?.all_use?.size ?? 0
      const allTotal = spaceInfo?.state?.data?.space_info?.all_total?.size ?? 1
      return (allUse / allTotal * 100).toFixed(2)
    })

    async function cloudDownload(defaultUrls = '') {
      if (await action.cloudDownload(store.nav.cid, store.path, defaultUrls))
        store.afterAction()
    }

    return () => (
      <>
        <div class="flex items-center justify-center pt-7 pb-4">
          <LogoWordmark role="img" aria-label="115Master" class="text-base-content h-10 w-auto" />
        </div>
        <div class="bg-base-content/5 mb-3 h-px w-full" />
        <Button color="primary" onClick={() => cloudDownload()}>
          <Icon class="text-xl" name={I.ADD_LINK} />
          离线下载
        </Button>
        <div class="bg-base-content/5 my-3 h-px w-full" />
        <div class={[...scrollbar('xs'), 'min-h-0 flex-1 overflow-y-auto']}>
          <Menu />
          {shortcuts.items.length > 0 && (
            <nav class="border-base-content/5 mt-3 border-t pt-3" aria-label="快捷入口">
              <h2 class="text-base-content/50 mb-1.5 px-4 text-xs font-medium">
                快捷入口
              </h2>
              <ul class="bg-base-content/3 flex w-full flex-col gap-0.5 rounded-xl p-1">
                {shortcuts.items.map(item => (
                  <FileDndTarget
                    key={item.id}
                    cid={item.id}
                    onDrop={files => props.onDragMove(item.id, files)}
                  >
                    {{ default: ({ targetProps, hovering }: { targetProps: FileDndTargetBindings, hovering: boolean }) => (
                      <li ref={targetProps.ref}>
                        <RouterLink
                          class="hover:bg-base-content/5 data-[drop-zone=true]:bg-primary/10 data-[drop-zone=true]:ring-primary flex h-9 w-full items-center justify-start rounded-lg border border-transparent px-3 text-sm font-normal transition-colors ease-[var(--ui-ease-standard)] data-[drop-zone=true]:ring-2 data-[drop-zone=true]:ring-inset"
                          activeClass="bg-primary/10 border-primary/10 text-primary font-medium"
                          data-drop-zone={hovering}
                          title={item.name}
                          to={{ name: 'drive', params: { cid: item.id } }}
                        >
                          <span class="truncate">{item.name}</span>
                        </RouterLink>
                      </li>
                    ) }}
                  </FileDndTarget>
                ))}
              </ul>
            </nav>
          )}
        </div>
        <div class="bg-base-content/5 my-3 h-px w-full" />
        <div class="mt-2 flex flex-none flex-col gap-1.5" v-show={spaceInfo.state?.state === true}>
          <div class="text-base-content/60 flex items-baseline gap-1.5 text-xs">
            <span class="text-base-content/85 font-medium">
              {format.fileSize(spaceInfo?.state?.data?.space_info?.all_use?.size ?? 0)}
            </span>
            <span>/</span>
            <span>{format.fileSize(spaceInfo?.state?.data?.space_info?.all_total?.size ?? 0)}</span>
          </div>
          <progress class="progress progress-sm progress-primary w-38" max={100} value={percent.value} />
        </div>
        <div class="bg-base-content/5 my-3 h-px w-full" />
      </>
    )
  },
})

export default SiderContent
