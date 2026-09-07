import type { Share } from '@115master/drive115'
import { Pagination, Pill } from '@115master/ui'
import { computed, ref, shallowRef } from 'vue'
import { useAppModal } from '@/app/modal'
import { router } from '@/app/router'
import { PAGINATION_LABELS } from '@/constants'
import { useQueryNav } from '@/hooks/useDriveNav'
import { useShortcutStore } from '@/store/shortcutList'
import { drive115 } from '@/utils/drive115Instance'
import FileBroswer from './FileBroswer'
import { createLocationCatalog } from './locations/locationCatalog'
import { createMoveLocationSource, createRecentLocationSource, createRootLocationSource, createShortcutLocationSource } from './locations/locationSources'

export interface FileBrowserPathSelection {
  cid: string
  path: Share.Entity.PathItem[]
}

export interface FileBrowserMoveOptions {
  intent: 'move'
  initialCid: string
}

export interface FileBrowserSaveOptions {
  intent: 'save'
  initialCid: string
}

export type FileBrowserPickOptions = FileBrowserMoveOptions | FileBrowserSaveOptions
export interface FileBrowserMoveSelection { cid: string }

/** 文件浏览器对话框 */
export function useFileBrowserDialog() {
  const modal = useAppModal()
  const shortcuts = useShortcutStore()

  function open(options: FileBrowserPickOptions): Promise<FileBrowserPathSelection | false> {
    const copy = options.intent === 'move'
      ? { title: '移动到', confirm: '移动到此目录' }
      : { title: '保存到', confirm: '保存' }
    const cid = ref(options.initialCid || '0')
    const keyword = ref('')
    const path = ref<Share.Entity.PathItem[] | null>(null)
    const page = shallowRef(1)
    const size = shallowRef(20)
    const total = shallowRef(0)
    const targetPath = computed(() => path.value?.map(item => item.name).join(' / '))
    const locations = createLocationCatalog([
      createRootLocationSource(),
      createShortcutLocationSource(shortcuts),
      ...(options.intent === 'save'
        ? [createRecentLocationSource(drive115.offline)]
        : [createMoveLocationSource(drive115.file)]),
    ])
    void locations.load()

    return new Promise((resolve, reject) => {
      let result: FileBrowserPathSelection | false = false
      let instance: ReturnType<typeof modal.open> | undefined
      const nav = useQueryNav(router, {
        defaultCid: options.initialCid || '0',
        onExit: () => instance?.close(),
      })

      instance = modal.open({
        label: copy.title,
        confirmText: copy.confirm,
        closeOnBackdrop: true,
        size: 'xl',
        immersive: true,
        actions: () => (
          <>
            {options.intent === 'save' && targetPath.value && (
              <div
                class="mr-auto hidden max-w-[min(22rem,30vw)] min-w-0 sm:block"
                role="status"
                aria-label="当前保存位置"
                aria-live="polite"
                data-file-browser-target
              >
                <span class="text-base-content/50 block text-xs">保存位置</span>
                <span class="block truncate text-sm font-medium" title={targetPath.value}>
                  {targetPath.value}
                </span>
              </div>
            )}
            {total.value > size.value && (
              <div
                class="flex w-full basis-full justify-center sm:absolute sm:left-1/2 sm:block sm:w-auto sm:basis-auto sm:-translate-x-1/2 max-sm:[&~.ui-button]:basis-0"
                data-file-browser-pagination
              >
                <Pill as="div" variant="glass-floating" size="sm" class="h-auto justify-center p-0 sm:p-1">
                  <Pagination
                    currentPage={page.value}
                    currentPageSize={size.value}
                    size="sm"
                    showSizeChanger={false}
                    total={total.value}
                    labels={PAGINATION_LABELS}
                    onCurrentPageChange={value => page.value = value}
                    onPageSizeChange={(value) => {
                      size.value = value
                      page.value = 1
                    }}
                  />
                </Pill>
              </div>
            )}
          </>
        ),
        content: () => (
          <div class="h-[calc(min(44rem,calc(100dvh-1rem))-2px)] sm:h-[min(50rem,calc(100dvh-11rem))]">
            <FileBroswer
              title={copy.title}
              cid={cid}
              page={page}
              size={size}
              total={total}
              keyword={keyword}
              defaultCid={options.initialCid || '0'}
              currentPathRef={options.intent === 'save' ? path : undefined}
              nav={nav}
              locations={locations}
            />
          </div>
        ),
        onConfirm: () => {
          if (options.intent === 'save' && (
            !path.value?.length
            || path.value[path.value.length - 1]?.cid !== cid.value
          )) {
            return false
          }
          result = {
            cid: cid.value,
            path: [...path.value ?? []],
          }
        },
      })

      void instance.closed.then((outcome) => {
        keyword.value = ''
        nav.dispose()
        if (outcome.reason === 'confirm')
          resolve(result)
        else
          resolve(false)
      }, (cause) => {
        keyword.value = ''
        nav.dispose()
        reject(cause)
      })
    })
  }

  function pick(options: FileBrowserMoveOptions): Promise<FileBrowserMoveSelection | false>
  function pick(options: FileBrowserSaveOptions): Promise<FileBrowserPathSelection | false>
  async function pick(options: FileBrowserPickOptions): Promise<FileBrowserMoveSelection | FileBrowserPathSelection | false> {
    const result = await open(options)
    if (!result)
      return false
    if (options.intent === 'move')
      return { cid: result.cid }
    return result
  }

  return { pick }
}
