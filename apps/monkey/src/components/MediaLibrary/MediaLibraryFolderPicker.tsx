import type { PropType } from 'vue'
import type { DriveDirectoryEntry, LibraryScopeFolder } from '@/mediaLibrary'
import { Button, FileName, Input, Skeleton } from '@115master/ui'
import { computed, defineComponent, nextTick, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import FileIcon from '@/components/FileIcon/FileIcon'
import FilePathSummary from '@/components/FilePath/FilePathSummary'
import { useNestedScroll } from '@/hooks/useNestedScroll'
import { I, Icon } from '@/icons'
import { useMediaLibraryStore } from '@/mediaLibrary'

export interface DraftScopeFolder extends LibraryScopeFolder {
  /** 从根到父级的祖先 cid 链（不含自身，不含 '0'），用于准确父子归并 */
  ancestorIds?: string[]
}

interface Crumb {
  cid: string
  name: string
}

function formatFolderSegments(crumbs: readonly Crumb[], name: string): string[] {
  const parts = crumbs.filter(c => c.cid !== '0').map(c => c.name)
  parts.push(name)
  return parts
}

function pathSegmentsOf(folder: DraftScopeFolder): string[] | undefined {
  if (folder.pathSegments?.length)
    return folder.pathSegments
  if (!folder.path)
    return undefined
  return folder.path.split(' / ')
}

function chipSegments(folder: DraftScopeFolder): string[] {
  const parts = pathSegmentsOf(folder) ?? [folder.name]
  // 合并父路径，保留可区分同名目录的中间层级，给末级名称单独留出空间。
  return parts.length > 2 ? [parts.slice(0, -1).join(' / '), parts[parts.length - 1]!] : parts
}

function isDescendantOf(candidate: DraftScopeFolder, ancestor: DraftScopeFolder): boolean {
  if (candidate.cid === ancestor.cid)
    return false
  // ancestorIds 存在时是唯一依据；不同分支下同名目录不能靠展示路径误判
  if (candidate.ancestorIds !== undefined)
    return candidate.ancestorIds.includes(ancestor.cid)
  const candidateParts = pathSegmentsOf(candidate)
  const ancestorParts = pathSegmentsOf(ancestor)
  if (!candidateParts || !ancestorParts || ancestorParts.length >= candidateParts.length)
    return false
  return ancestorParts.every((part, index) => candidateParts[index] === part)
}

export const MediaLibraryFolderPicker = defineComponent({
  name: 'MediaLibraryFolderPicker',
  props: {
    draft: {
      type: Array as PropType<DraftScopeFolder[]>,
      required: true,
    },
    confirmLabel: {
      type: String,
      default: '完成',
    },
    hideConfirm: Boolean,
    onUpdateDraft: {
      type: Function as PropType<(next: DraftScopeFolder[]) => void>,
      required: true,
    },
    onConfirm: {
      type: Function as PropType<() => void>,
      required: true,
    },
  },
  setup(props) {
    const mediaLibrary = useMediaLibraryStore()
    const upButton = ref<HTMLButtonElement>()
    const directoryList = ref<HTMLElement | null>(null)
    const crumbs = ref<Crumb[]>([{ cid: '0', name: '全部文件' }])
    const folders = shallowRef<DriveDirectoryEntry[]>([])
    const search = ref('')
    const visibleFolders = computed(() => {
      const term = search.value.trim().toLowerCase()
      return term ? folders.value.filter(entry => entry.name.toLowerCase().includes(term)) : folders.value
    })
    const loading = ref(false)
    const loadError = ref('')
    let controller: AbortController | null = null

    const currentCrumb = computed(() => crumbs.value[crumbs.value.length - 1]!)
    const parentCrumb = computed(() => crumbs.value[crumbs.value.length - 2])
    const currentAncestorIds = computed(() => crumbs.value.filter(c => c.cid !== '0').map(c => c.cid))
    const selectedSet = computed(() => new Set(props.draft.map(item => item.cid)))

    function scrollContainer() {
      // 首次开启时仅目录列表滚动，面板和偏好设置则随外层滚动。
      for (let el = directoryList.value; el; el = el.parentElement) {
        if (['auto', 'scroll'].includes(getComputedStyle(el).overflowY))
          return el
      }
    }

    useNestedScroll(() => crumbs.value.length, scrollContainer, () => !loading.value && !loadError.value)

    async function loadDirectory(cid: string) {
      controller?.abort()
      const nextController = new AbortController()
      controller = nextController
      loading.value = true
      loadError.value = ''
      try {
        const list = await mediaLibrary.listSubfolders(cid, nextController.signal)
        if (nextController.signal.aborted)
          return
        folders.value = list
      }
      catch (error) {
        if (nextController.signal.aborted)
          return
        loadError.value = error instanceof Error ? error.message : '加载目录失败，请重试'
        folders.value = []
      }
      finally {
        if (controller === nextController)
          loading.value = false
      }
    }

    watch(
      () => currentCrumb.value.cid,
      async (cid, previous) => {
        search.value = ''
        const origin = upButton.value
        const returning = origin && document.activeElement === origin
        await loadDirectory(cid)
        if (!returning)
          return
        await nextTick()
        // 返回父目录需要等待原行渲染，期间已移走的焦点不能被抢回。
        if (cid !== currentCrumb.value.cid || (document.activeElement !== origin && document.activeElement !== document.body))
          return
        const entries = directoryList.value?.querySelectorAll<HTMLButtonElement>('[data-ml-folder-enter]')
        const entry = Array.from(entries ?? []).find(button => button.dataset.mlFolderEnter === previous)
        entry?.focus({ preventScroll: true })
      },
      { immediate: true },
    )

    onBeforeUnmount(() => {
      controller?.abort()
    })

    function isInheritedByAncestor(cid: string, path: string): boolean {
      const candidate: DraftScopeFolder = {
        cid,
        name: '',
        path,
        ancestorIds: currentAncestorIds.value,
      }
      return props.draft.some(selected => isDescendantOf(candidate, selected))
    }

    function toggleFolder(entry: DriveDirectoryEntry) {
      const pathSegments = formatFolderSegments(crumbs.value, entry.name)
      const path = pathSegments.join(' / ')
      if (isInheritedByAncestor(entry.cid, path))
        return
      if (selectedSet.value.has(entry.cid)) {
        props.onUpdateDraft(props.draft.filter(item => item.cid !== entry.cid))
        return
      }
      const nextItem: DraftScopeFolder = {
        cid: entry.cid,
        name: entry.name,
        path,
        ancestorIds: [...currentAncestorIds.value],
        pathSegments,
      }
      const merged = props.draft.filter(existing => !isDescendantOf(existing, nextItem))
      props.onUpdateDraft([...merged, nextItem])
    }

    async function removeSelected(cid: string, event: MouseEvent) {
      props.onUpdateDraft(props.draft.filter(item => item.cid !== cid))
      const button = event.currentTarget
      if (event.detail !== 0 || !(button instanceof HTMLButtonElement))
        return
      const adjacent = button.nextElementSibling ?? button.previousElementSibling
      await nextTick()
      if (adjacent instanceof HTMLButtonElement) {
        adjacent.focus()
        return
      }
      const inputs = directoryList.value?.querySelectorAll<HTMLInputElement>('[data-ml-folder-checkbox]:enabled')
      const checkbox = Array.from(inputs ?? []).find(input => input.dataset.mlFolderCheckbox === cid)
      const target = checkbox ?? inputs?.[0] ?? upButton.value
      target?.focus()
    }

    function drillInto(entry: DriveDirectoryEntry, event: MouseEvent) {
      crumbs.value = [...crumbs.value, { cid: entry.cid, name: entry.name }]
      if (event.detail === 0)
        void nextTick(() => upButton.value?.focus())
    }

    function goUp() {
      if (crumbs.value.length > 1)
        crumbs.value = crumbs.value.slice(0, -1)
    }

    return () => (
      <div class="flex flex-col gap-3" data-media-library-folder-picker="">
        <p class="ui-text-muted text-sm">包含所选目录里的所有子目录。</p>

        <Input
          type="search"
          aria-label="搜索当前目录下的文件夹"
          placeholder="搜索当前目录下的文件夹"
          modelValue={search.value}
          onUpdate:modelValue={value => search.value = String(value)}
        />
        <div class="flex items-center gap-1.5 py-1 text-sm">
          {parentCrumb.value
            ? (
                <>
                  <button
                    ref={upButton}
                    type="button"
                    class="text-primary hover:bg-base-content/5 inline-flex max-w-[50%] shrink-0 cursor-pointer items-center gap-1 rounded-lg px-2 py-1 text-sm font-medium"
                    data-ml-folder-up=""
                    onClick={goUp}
                  >
                    <Icon name={I.LEFT} size="xs" class="shrink-0" aria-hidden="true" />
                    <FileName name={parentCrumb.value.name} directory />
                  </button>
                  <Icon name={I.RIGHT} size="xs" class="ui-text-muted shrink-0" aria-hidden="true" />
                  <FileName class="min-w-0 font-medium" name={currentCrumb.value.name} directory />
                </>
              )
            : (
                <span class="font-medium">全部文件</span>
              )}
        </div>

        <div ref={directoryList} class="ml-group min-h-24">
          {loading.value
            ? (
                <div role="status" aria-label="正在加载目录">
                  {[0, 1, 2].map(key => (
                    <div key={key} class="border-base-content/10 flex min-h-12 items-center gap-2.5 border-t first:border-t-0">
                      <Skeleton class="size-4" />
                      <Skeleton class="size-5" />
                      <Skeleton class="h-3 w-1/2" />
                    </div>
                  ))}
                </div>
              )
            : loadError.value
              ? (
                  <div class="flex flex-col items-center gap-2 py-6 text-center">
                    <p class="ui-text-muted text-sm" role="alert">{loadError.value}</p>
                    <Button size="sm" class="min-h-10 min-w-16" variant="soft" onClick={() => loadDirectory(currentCrumb.value.cid)}>
                      重试
                    </Button>
                  </div>
                )
              : visibleFolders.value.length === 0
                ? (
                    <p class="ui-text-muted py-6 text-center text-sm">{search.value.trim() ? '没有符合搜索条件的文件夹' : '当前目录下没有子目录'}</p>
                  )
                : (
                    <div role="list" aria-label="目录列表">
                      {visibleFolders.value.map((entry) => {
                        const inherited = isInheritedByAncestor(entry.cid, formatFolderSegments(crumbs.value, entry.name).join(' / '))
                        const checked = inherited || selectedSet.value.has(entry.cid)
                        return (
                          <div
                            key={entry.cid}
                            role="listitem"
                            data-ml-folder-row={entry.cid}
                            class="border-base-content/10 flex min-h-12 items-center gap-1 border-t first:border-t-0"
                          >
                            <label
                              class="hover:text-primary flex min-h-11 min-w-0 flex-1 cursor-pointer items-center gap-2.5 py-1.5 text-left text-sm"
                              data-ml-folder-select={entry.cid}
                            >
                              <input
                                type="checkbox"
                                class="checkbox checkbox-sm checkbox-primary shrink-0"
                                checked={checked}
                                disabled={inherited}
                                aria-label={inherited ? `${entry.name}（已由上级目录包含）` : `选择 ${entry.name}`}
                                data-ml-folder-checkbox={entry.cid}
                                onChange={() => toggleFolder(entry)}
                              />
                              <FileIcon data={{ fc: 0 }} size="md" class="shrink-0" aria-hidden="true" />
                              <FileName class="min-w-0 flex-1" name={entry.name} directory />
                            </label>
                            <button
                              type="button"
                              class="hover:text-primary flex min-h-11 min-w-11 shrink-0 cursor-pointer items-center justify-center rounded-lg"
                              aria-label={`进入 ${entry.name}`}
                              title={`进入 ${entry.name}`}
                              data-ml-folder-enter={entry.cid}
                              onClick={event => drillInto(entry, event)}
                            >
                              <Icon name={I.RIGHT} size="sm" class="ui-text-muted shrink-0" aria-hidden="true" />
                            </button>
                          </div>
                        )
                      })}
                    </div>
                  )}
        </div>

        <div class="ui-text-muted text-xs" role="status" data-ml-selected-count="">
          {`已选 ${props.draft.length} 个目录`}
        </div>

        {props.draft.length > 0 && (
          <div class="flex flex-wrap gap-1.5">
            {props.draft.map(item => (
              <button
                key={item.cid}
                type="button"
                class="bg-base-300 hover:bg-primary/12 hover:text-primary inline-flex max-w-full cursor-pointer items-center gap-1 rounded-lg px-2.5 py-1 text-xs transition-colors"
                aria-label={`移除 ${item.path || item.name}`}
                data-ml-folder-chip={item.cid}
                onClick={event => removeSelected(item.cid, event)}
              >
                <FilePathSummary segments={chipSegments(item)} />
                <Icon name={I.CLOSE} size="xs" class="shrink-0" aria-hidden="true" />
              </button>
            ))}
          </div>
        )}

        {!props.hideConfirm && (
          <Button
            color="primary"
            variant="solid"
            class="mt-3 h-11 w-full rounded-xl"
            disabled={props.draft.length === 0}
            data-ml-folder-confirm=""
            onClick={props.onConfirm}
          >
            {props.confirmLabel}
          </Button>
        )}
      </div>
    )
  },
})

export default MediaLibraryFolderPicker
