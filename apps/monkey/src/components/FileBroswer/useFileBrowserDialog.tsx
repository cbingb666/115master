import type { Share } from '@115master/drive115'
import { Button, Pagination } from '@115master/ui'
import { computed, hasInjectionContext, inject, ref, shallowRef, watch } from 'vue'
import { routerKey } from 'vue-router'
import { useAppModal } from '@/app/modal'
import { router as applicationRouter } from '@/app/router'
import { ALL_FILES_LABEL, PAGINATION_LABELS, PAGINATION_PAGE_SIZE_OPTIONS } from '@/constants'
import { useDriveListMode } from '@/hooks/useDriveListMode'
import { useQueryNav } from '@/hooks/useDriveNav'
import { useFilePageSize } from '@/hooks/useFilePageSize'
import { useShortcutStore } from '@/store/shortcutList'
import { destinationIssue } from '@/transfers/destination'
import { drive115 } from '@/utils/drive115Instance'
import FileBroswer from './FileBroswer'
import { canPickFile } from './fileSelection'
import { createLocationCatalog } from './locations/locationCatalog'
import { createMoveLocationSource, createRecentLocationSource, createRootLocationSource, createShortcutLocationSource } from './locations/locationSources'

export interface FileBrowserPathSelection {
  cid: string
  path: Share.Entity.PathItem[]
}

export interface FileBrowserMoveOptions {
  intent: 'move'
  initialCid: string
  /** 排除这些文件夹及其后代作为移动目标。 */
  exclude?: readonly string[]
}

interface DirectoryOptions {
  initialCid: string
  transfer?: boolean
  blocked?: { cid: string, message: string }
  signal?: AbortSignal
}

export interface FileBrowserSaveOptions extends DirectoryOptions {
  intent: 'save'
}

export interface FileBrowserUploadOptions extends DirectoryOptions {
  intent: 'upload'
}

export interface FileBrowserFileOptions {
  intent: 'file'
  initialCid: string
  title?: string
  extensions?: readonly string[]
}

export type FileBrowserPickOptions = FileBrowserMoveOptions | FileBrowserSaveOptions | FileBrowserUploadOptions | FileBrowserFileOptions
export interface FileBrowserMoveSelection { cid: string }

/** 文件浏览器对话框 */
export function useFileBrowserDialog() {
  const modal = useAppModal()
  const router = hasInjectionContext() ? inject(routerKey, applicationRouter) : applicationRouter
  const shortcuts = useShortcutStore()
  const pageSize = useFilePageSize()
  const loadMode = useDriveListMode()

  function open(options: FileBrowserPickOptions): Promise<FileBrowserPathSelection | Share.Entity.FileItem | false> {
    const signal = 'signal' in options ? options.signal : undefined
    if (signal?.aborted)
      return Promise.resolve(false)
    const copy = options.intent === 'file'
      ? { title: options.title ?? '选择文件', confirm: '选择文件', emptyTitle: undefined }
      : options.intent === 'move'
        ? { title: '移动到', confirm: '移动到此目录', emptyTitle: '没有子文件夹，可移动到这里' }
        : options.intent === 'upload'
          ? { title: '上传到', confirm: options.transfer ? '保存到此目录' : '上传到此目录', emptyTitle: '没有子文件夹，可上传到这里' }
          : { title: '保存到', confirm: '保存到此目录', emptyTitle: '没有子文件夹，可保存到这里' }
    const cid = ref(options.initialCid || '0')
    const keyword = ref('')
    const path = ref<Share.Entity.PathItem[] | null>(null)
    const exclude = new Set(options.intent === 'move' ? options.exclude : [])
    const selectingDirectory = options.intent === 'save' || options.intent === 'upload'
    const transfer = selectingDirectory && options.transfer
    const rejected = shallowRef(selectingDirectory ? options.blocked : undefined)
    const temporary = ref('')
    watch(cid, () => temporary.value = '')
    const selectedPath = computed(() => {
      if (transfer && cid.value === '0' && path.value?.length === 0)
        return [{ cid: '0', name: ALL_FILES_LABEL, aid: '1', pid: '0', p_cid: '0', isp: '', iss: '', fv: '', fvs: '' }]
      return path.value
    })
    const warning = computed(() => rejected.value?.cid === cid.value ? rejected.value.message : '')
    const blocked = computed(() => !!warning.value || exclude.has(cid.value) || path.value?.some(item => exclude.has(item.cid)))
    const emptyTitle = computed(() => blocked.value ? '没有子文件夹' : copy.emptyTitle)
    const valid = computed(() => (!transfer || !keyword.value.trim()) && selectedPath.value?.[selectedPath.value.length - 1]?.cid === cid.value && !blocked.value)
    const page = shallowRef(1)
    const size = shallowRef(pageSize.value)
    const mode = shallowRef(loadMode.value)
    const total = shallowRef(0)
    const locations = createLocationCatalog([
      createRootLocationSource(),
      createShortcutLocationSource(shortcuts),
      ...(options.intent !== 'move'
        ? [createRecentLocationSource(drive115.offline)]
        : [createMoveLocationSource(drive115.file)]),
    ])
    void locations.load()

    return new Promise((resolve, reject) => {
      let result: FileBrowserPathSelection | Share.Entity.FileItem | false = false
      let instance: ReturnType<typeof modal.open> | undefined
      const nav = useQueryNav(router, {
        defaultCid: options.initialCid || '0',
        onExit: () => instance?.close(),
      })

      instance = modal.open({
        label: copy.title,
        confirmText: copy.confirm,
        get showConfirm() { return selectingDirectory && (!transfer || valid.value) },
        showCancel: options.intent !== 'move',
        confirmOnEnter: false,
        closeOnBackdrop: true,
        size: 'xl',
        immersive: 'translucent',
        inset: false,
        initialFocus: '[data-file-browser-title]',
        actions: () => (
          <>
            {transfer && valid.value && (
              <p class="ui-text-muted me-auto max-h-16 min-w-0 overflow-y-auto text-sm [overflow-wrap:anywhere] max-sm:basis-full">
                {selectedPath.value?.map(item => item.name).join(' › ')}
                {temporary.value && <span role="status" class="text-error block">{temporary.value}</span>}
              </p>
            )}
            {transfer && !valid.value && (
              <>
                {warning.value && <p role="status" class="text-error w-full text-sm">{warning.value}</p>}
                <Button class="order-last sm:rounded-lg" color="primary" variant="solid" disabled>{copy.confirm}</Button>
              </>
            )}
            {options.intent === 'file' && (
              <p class="ui-text-muted mr-auto text-sm">
                {options.extensions?.length ? `支持 ${options.extensions.map(value => value.replace(/^\./, '').toUpperCase()).join('、')} 文件，点击文件即可选择` : '点击文件即可选择'}
              </p>
            )}
            {mode.value === 'pagination' && total.value > 0 && (
              <div
                class="order-first flex w-full basis-full justify-center lg:absolute lg:left-1/2 lg:order-none lg:block lg:w-auto lg:basis-auto lg:-translate-x-1/2 max-sm:[&~.ui-button]:basis-0"
                data-file-browser-pagination
                data-single-page={total.value <= size.value}
              >
                <Pagination
                  variant="solid"
                  currentPage={page.value}
                  currentPageSize={size.value}
                  size="sm"
                  total={total.value}
                  labels={PAGINATION_LABELS}
                  pageSizeOptions={PAGINATION_PAGE_SIZE_OPTIONS}
                  onCurrentPageChange={value => page.value = value}
                  onCurrentPageSizeChange={value => size.value = value}
                />
              </div>
            )}
            {options.intent === 'move' && (
              <>
                {blocked.value && (
                  <p role="status" class="text-error order-first w-full text-sm">不能移动到自身或其子目录</p>
                )}
                <Button class="sm:rounded-lg" variant="ghost" onClick={() => instance?.close()}>取消</Button>
                <Button
                  class="sm:rounded-lg"
                  color="primary"
                  variant="solid"
                  disabled={!valid.value}
                  onClick={() => {
                    if (!valid.value)
                      return
                    result = { cid: cid.value, path: [...path.value ?? []] }
                    instance?.close()
                  }}
                >
                  {copy.confirm}
                </Button>
              </>
            )}
          </>
        ),
        content: () => (
          <div class="file-browser h-[calc(min(44rem,calc(100dvh-1rem))-2px)] sm:h-[min(50rem,calc(100dvh-11rem))]">
            <FileBroswer
              title={copy.title}
              cid={cid}
              page={page}
              size={size}
              mode={mode}
              total={total}
              keyword={keyword}
              defaultCid={options.initialCid || '0'}
              currentPathRef={path}
              nav={nav}
              locations={locations}
              emptyTitle={emptyTitle.value}
              fileExtensions={options.intent === 'file' ? options.extensions : undefined}
              onPickFile={options.intent === 'file'
                ? (file) => {
                    if (!canPickFile(file, options.extensions))
                      return
                    result = file
                    instance?.close()
                  }
                : undefined}
            />
          </div>
        ),
        onConfirm: () => {
          if (signal?.aborted || options.intent === 'file' || !valid.value) {
            return false
          }
          const selected = { cid: cid.value, path: [...selectedPath.value ?? []] }
          if (!transfer) {
            result = selected
            return
          }
          return destinationIssue('current', selected.cid, selected.path.map(item => item.name).join(' / '), signal).then((issue) => {
            if (signal?.aborted || !valid.value || selected.cid !== cid.value)
              return false
            if (issue) {
              if (issue.kind === 'retry')
                temporary.value = issue.message
              else
                rejected.value = { cid: selected.cid, message: issue.message }
              return false
            }
            result = selected
          })
        },
      })

      const cancel = () => {
        nav.dispose()
        instance?.close()
      }
      signal?.addEventListener('abort', cancel, { once: true })
      if (signal?.aborted)
        cancel()
      void instance.closed.then((outcome) => {
        signal?.removeEventListener('abort', cancel)
        nav.dispose()
        if (outcome.reason === 'confirm' || result)
          resolve(result)
        else
          resolve(false)
      }, (cause) => {
        signal?.removeEventListener('abort', cancel)
        nav.dispose()
        reject(cause)
      })
    })
  }

  function pick(options: FileBrowserFileOptions): Promise<Share.Entity.FileItem | false>
  function pick(options: FileBrowserMoveOptions): Promise<FileBrowserMoveSelection | false>
  function pick(options: FileBrowserSaveOptions | FileBrowserUploadOptions): Promise<FileBrowserPathSelection | false>
  async function pick(options: FileBrowserPickOptions): Promise<FileBrowserMoveSelection | FileBrowserPathSelection | Share.Entity.FileItem | false> {
    const result = await open(options)
    if (!result)
      return false
    if ('fc' in result)
      return result
    if (options.intent === 'move')
      return { cid: result.cid }
    return result
  }

  return { pick }
}
