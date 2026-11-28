import type { Api } from '@115master/drive115'
import type { ActionMenuGroup } from '@115master/ui'
import type { PropType } from 'vue'
import type { FileListViewportHandle } from '@/components/FileList/FileListViewport'
import type { ExtractionState } from '@/hooks/useExtraction'
import { ActionMenu, Button, DialogHeader, Input, scrollbar, useCollectionSelection, useModalMonitor } from '@115master/ui'
import { format } from '@115master/utils'
import { useElementSize, useEventListener } from '@vueuse/core'
import { computed, defineComponent, ref, shallowRef, Transition, useModel, watch } from 'vue'
import { appearance } from '@/components/FileItem/appearance'
import FileListViewport from '@/components/FileList/FileListViewport'
import FileName from '@/components/FileName'
import FilePath from '@/components/FilePath/FilePath'
import FileViewType from '@/components/FileViewType/FileViewType'
import { extractKey } from '@/hooks/useExtraction'
import { I, Icon } from '@/icons'
import { actionIcon } from '@/utils/action'
import { Utils115 } from '@/utils/utils115'

const ExtractContent = defineComponent({
  name: 'ExtractContent',
  props: {
    name: { type: String, required: true },
    state: { type: Object as PropType<ExtractionState>, required: true },
    form: { type: String, default: 'extract-password' },
    picking: { type: Boolean, default: false },
    error: String,
    password: { type: String, default: '' },
  },
  emits: {
    'toggle': (_item: Api.ExtractApi.Res.ExtractFileItem) => true,
    'navigate': (_path: string[]) => true,
    'more': () => true,
    'unlock': (_secret: string) => true,
    'retry': () => true,
    'quick': () => true,
    'update:password': (_password: string) => true,
  },
  setup(props, { emit }) {
    const password = useModel(props, 'password')
    const modal = useModalMonitor()
    const ready = computed(() => props.state.phase === 'ready')
    const busy = computed(() => props.state.loading || props.picking)
    const processing = computed(() => ['idle', 'checking', 'extracting', 'saving'].includes(props.state.phase))
    const label = computed(() => props.state.phase === 'saving' ? '正在保存到网盘' : props.state.phase === 'extracting' ? '正在解压' : '正在读取压缩包')
    const root = ref<HTMLElement>()
    const dialog = computed(() => root.value?.closest('dialog'))
    const container = ref<HTMLElement>()
    const listRef = shallowRef<FileListViewportHandle>()
    const dimensions = useElementSize(container)
    const columns = computed(() => dimensions.width.value >= 640 ? 4 : dimensions.width.value >= 480 ? 3 : 2)
    const view = ref<'list' | 'card'>('list')
    const path = computed(() => [props.name, ...props.state.path].map((name, index) => ({
      name,
      cid: String(index),
      pid: String(Math.max(0, index - 1)),
      aid: '1',
      p_cid: String(Math.max(0, index - 1)),
      isp: '',
      iss: '',
      fv: '',
      fvs: '',
    })))

    function icon(item: Api.ExtractApi.Res.ExtractFileItem) {
      if (item.file_category === 0)
        return I.FILE_FOLDER
      const extension = item.file_name.split('.').pop()?.toLowerCase() ?? ''
      if (Utils115.isImage(extension))
        return I.FILE_IMAGE
      if (['mp4', 'mkv', 'avi', 'mov', 'wmv', 'webm', 'ts', 'm4v'].includes(extension))
        return Utils115.getVideoIcon(0)
      return Utils115.getFileExtensionIcon(extension)
    }

    function navigate(depth: string) {
      if (!props.picking)
        emit('navigate', props.state.path.slice(0, Number(depth)))
    }

    const selection = useCollectionSelection({
      items: () => props.state.items,
      key: extractKey,
      container: () => ready.value && !busy.value ? container.value : undefined,
      queryKeysInRect: rect => listRef.value?.queryKeysInRect(rect),
      selection: {
        has: item => props.state.selected.has(extractKey(item)),
        size: () => props.state.selected.size,
        set: (item, checked) => {
          if (!busy.value && checked !== props.state.selected.has(extractKey(item)))
            emit('toggle', item)
        },
        clear: () => {
          if (!busy.value)
            props.state.items.filter(item => props.state.selected.has(extractKey(item))).forEach(item => emit('toggle', item))
        },
      },
      onActivate: (item) => {
        if (busy.value)
          return
        if (item.file_category === 0) {
          emit('navigate', [...props.state.path, item.file_name])
          return
        }
        selection.set(item, true)
      },
    })
    const actions = computed<ActionMenuGroup[]>(() => [[{
      id: 'quick',
      label: '解压到当前',
      leading: actionIcon(I.DOWNLOAD),
      disabled: busy.value || !props.state.selected.size,
      onSelect: () => emit('quick'),
    }]])

    /** 在弹窗内消费选择快捷键，避免同时改变底层 Drive 的选择或关闭弹窗。 */
    function shortcut(event: KeyboardEvent) {
      if (event.defaultPrevented)
        return
      if (event.key === 'Escape') {
        if (selection.menu.value)
          return
        if (ready.value && selection.active.value) {
          event.preventDefault()
          event.stopPropagation()
          selection.clear()
          return
        }
        if (!dialog.value)
          event.stopPropagation()
        return
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'a' && !(event.target as HTMLElement).closest('input:not([type=checkbox]):not([type=radio]), textarea, [contenteditable]')) {
        event.preventDefault()
        event.stopPropagation()
        if (ready.value && !busy.value)
          selection.selectAll()
      }
    }

    useEventListener(document, 'keydown', (event) => {
      if (root.value && modal.element.value?.contains(root.value))
        shortcut(event)
    }, { capture: true })
    useEventListener(root, 'keydown', (event) => {
      if (!modal.active.value)
        shortcut(event)
    }, { capture: true })
    watch(() => props.state.path, () => {
      if (container.value)
        container.value.scrollTop = 0
    })

    function unlock() {
      if (!password.value)
        return
      const value = password.value
      password.value = ''
      emit('unlock', value)
    }

    return () => (
      <section ref={root} class={['relative flex max-h-[calc(100dvh-1rem)] min-h-0 min-w-0 flex-col', ready.value ? 'h-[calc(min(44rem,calc(100dvh-1rem))-2px)] sm:h-[min(50rem,calc(100dvh-11rem))]' : '']} aria-label="压缩包内容">
        <div ref={container} class={['relative flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto overscroll-y-none px-4 sm:px-6', ...scrollbar(), ready.value ? 'pb-36 sm:pb-28' : 'pb-24']} aria-busy={props.state.loading} tabindex={ready.value ? 0 : undefined} aria-label={ready.value ? '压缩包文件浏览' : undefined}>
          <DialogHeader class="-mx-4 sm:-mx-6">
            <div class="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 px-4 sm:px-6">
              <h2 class="col-span-2 flex h-15 min-w-0 items-center truncate text-lg font-semibold">解压缩</h2>
              {ready.value && (
                <FilePath class="col-start-1 row-start-2 min-w-0 pb-3" path={path.value} parent={props.state.path.length ? String(props.state.path.length - 1) : undefined} icon={props.state.path.length ? I.FILE_FOLDER : I.FILE_ARCHIVE} onNavigate={navigate}>
                  {{ current: (name: string) => <FileName name={name} directory={props.state.path.length > 0} /> }}
                </FilePath>
              )}
              {ready.value && (
                <div role="group" aria-label="压缩包工具" class="col-start-2 row-start-2 flex items-center gap-2 pb-3">
                  {selection.active.value && (
                    <Button aria-label="退出多选" title="取消选择" variant="soft" class="rounded-full max-sm:w-10 max-sm:px-0" disabled={busy.value} onClick={selection.clear}>
                      <Icon name={I.CLOSE} size="md" />
                      <span class="tabular-nums max-sm:sr-only">
                        {props.state.selected.size}
                        {' '}
                        项
                      </span>
                    </Button>
                  )}
                  {!selection.allSelected.value && (
                    <Button aria-label="全选已加载项" variant="ghost" class="rounded-full max-sm:w-10 max-sm:px-0" disabled={busy.value || !props.state.items.length} onClick={selection.selectAll}>
                      <Icon name={I.SELECT_ALL} size="md" />
                      <span class="max-sm:sr-only">全选</span>
                    </Button>
                  )}
                  <FileViewType value={view.value} onUpdateValue={value => view.value = value} />
                </div>
              )}
            </div>
          </DialogHeader>
          {!ready.value && (
            <div class="flex min-w-0 items-center gap-3">
              <Icon name={I.FILE_ARCHIVE} size="lg" class="text-primary shrink-0" />
              <p dir="auto" class="app-file-name-wrap min-w-0 font-medium">{props.name}</p>
            </div>
          )}
          {(props.error || props.state.error) && (
            <div role="alert" class="bg-error/10 flex flex-wrap items-center gap-3 rounded-xl p-4">
              <p class="min-w-0 flex-1 break-words">{props.error || props.state.error}</p>
              {!props.error && props.state.retryable && <Button variant="soft" size="sm" disabled={props.state.loading} onClick={() => emit('retry')}>重试</Button>}
            </div>
          )}
          {props.state.phase === 'password' && (
            <form
              id={props.form}
              class="flex flex-col gap-3 py-4"
              onSubmit={(event) => {
                event.preventDefault()
                unlock()
              }}
            >
              <label class="flex flex-col gap-2">
                <span class="font-medium">解压密码</span>
                <Input modelValue={password.value} onUpdate:modelValue={value => password.value = String(value)} type="password" autocomplete="off" class="w-full" placeholder="请输入压缩包密码" required />
              </label>
            </form>
          )}
          {processing.value && (
            <div class="flex flex-col gap-3 py-8" role="status" aria-live="polite">
              <p class="text-center">
                {label.value}
                {props.state.phase !== 'idle' && props.state.phase !== 'checking' && ` ${props.state.progress}%`}
              </p>
              <progress class="progress progress-primary w-full" aria-label={label.value} value={props.state.phase === 'checking' || props.state.phase === 'idle' ? undefined : props.state.progress} max={100} />
              <p class="text-base-content/70 text-center text-sm">隐藏窗口会停止进度查询，已提交的云端任务仍会继续。</p>
            </div>
          )}
          {props.state.phase === 'done' && <p role="status" class="py-8 text-center font-medium">已保存到网盘</p>}
          {ready.value && (
            <FileListViewport
              ref={listRef}
              items={props.state.items}
              getKey={extractKey}
              viewType={view.value}
              columns={columns.value}
              getScrollElement={() => container.value}
              label="解压文件列表"
              completion={false}
              class={view.value === 'list' ? '-mx-4 w-auto! sm:-mx-6' : undefined}
              loading={props.state.loading && !props.state.items.length}
              empty={!props.state.items.length}
              emptyTitle="此目录为空"
              infinite={props.state.more || (props.state.loading && !!props.state.items.length)}
              hasMore={props.state.more && !props.picking}
              loadingMore={props.state.loading}
              loadMoreError={props.state.error || props.error || null}
              onLoadMore={() => emit('more')}
              v-slots={{
                item: ({ item, index }: { item: object, index: number }) => {
                  const file = item as Api.ExtractApi.Res.ExtractFileItem
                  const itemProps = selection.itemProps(file)
                  const itemIcon = icon(file)
                  return (
                    <div
                      role="listitem"
                      aria-posinset={index + 1}
                      aria-setsize={props.state.items.length}
                      data-file-list-index={index}
                      {...itemProps}
                      class={[appearance, 'select-none [--main-content-gutter:0.75rem]', view.value === 'card' ? '' : 'px-4 sm:px-6']}
                      data-view-type={view.value}
                      data-checked={props.state.selected.has(extractKey(file))}
                      data-stripe={index % 2 ? 'even' : 'odd'}
                      data-select-mode={selection.active.value}
                      inert={busy.value}
                    >
                      <Transition enterActiveClass="transition duration-300 motion-reduce:transition-none" leaveActiveClass="transition duration-300 motion-reduce:transition-none" enterFromClass={view.value === 'list' ? '-translate-x-9 opacity-0' : 'opacity-0'} leaveToClass={view.value === 'list' ? '-translate-x-9 opacity-0' : 'opacity-0'}>
                        {selection.active.value && <input type="checkbox" class={['checkbox checkbox-sm checkbox-primary shrink-0', view.value === 'card' ? 'ui-z-cover absolute top-3 left-3' : 'ui-z-cover absolute top-1/2 left-4 -translate-y-1/2 sm:left-6']} aria-label={`选择 ${file.file_name}`} checked={props.state.selected.has(extractKey(file))} disabled={busy.value} onChange={() => selection.set(file, !props.state.selected.has(extractKey(file)))} />}
                      </Transition>
                      <a
                        href="#"
                        draggable={false}
                        class={['focus-visible:outline-primary flex min-w-0 flex-1 cursor-pointer rounded-lg text-left outline-offset-2 focus:outline-none focus-visible:outline-2 focus-visible:outline-solid', view.value === 'card' ? 'flex-col' : 'min-h-16 items-center gap-3 transition-[padding-left] duration-300 motion-reduce:transition-none', selection.active.value && view.value === 'list' ? 'pl-9' : '']}
                        aria-label={`${file.file_category === 0 ? '打开文件夹' : '选择文件'} ${file.file_name}`}
                        title={file.file_name}
                        onClick={event => event.preventDefault()}
                        onKeydown={(event) => {
                          if (event.key === ' ') {
                            event.preventDefault()
                            selection.set(file, !props.state.selected.has(extractKey(file)))
                          }
                        }}
                      >
                        <span class={['relative flex shrink-0 items-center justify-center', view.value === 'card' ? 'bg-base-content/3 aspect-video w-full rounded-lg' : 'size-14']}>
                          {String(itemIcon).startsWith('https://') ? <img src={String(itemIcon)} draggable={false} alt="" class={['object-contain drop-shadow-md', view.value === 'card' ? 'absolute h-3/5 w-3/5' : 'size-12']} /> : <Icon name={(file.file_category === 0 ? I.FILE_FOLDER : I.FILE_IMAGE)} size="custom" class={['text-primary/80 drop-shadow-md', view.value === 'card' ? 'absolute h-3/5 w-3/5' : 'size-12']} />}
                        </span>
                        <span class={['flex min-w-0 flex-1 gap-2', view.value === 'card' ? 'w-full flex-col p-3' : 'flex-col justify-center gap-0.5 sm:flex-row sm:items-center sm:gap-4']}>
                          <FileName name={file.file_name} directory={file.file_category === 0} lines={view.value === 'card' ? 4 : 1} title={false} class={['min-w-0 flex-1 text-sm', view.value === 'card' && 'font-medium']} />
                          <span class={['text-base-content/70 shrink-0 text-xs', view.value === 'list' ? 'sm:w-20 sm:text-right' : '']}>{file.file_category === 0 ? '文件夹' : format.fileSize(file.size)}</span>
                        </span>
                      </a>
                      {file.file_category === 0
                        ? (
                            <Button
                              variant="ghost"
                              shape="circle"
                              class={view.value === 'card' ? 'ui-z-cover absolute top-2 right-2' : 'ml-3 w-10 shrink-0 self-center'}
                              aria-label={`进入文件夹 ${file.file_name}`}
                              disabled={busy.value}
                              onClick={(event) => {
                                event.stopPropagation()
                                emit('navigate', [...props.state.path, file.file_name])
                              }}
                            >
                              <Icon name={I.RIGHT} />
                            </Button>
                          )
                        : view.value === 'list' && <span aria-hidden="true" class="ml-3 w-10 shrink-0" />}
                    </div>
                  )
                },
              }}
            />
          )}
          {ready.value && <ActionMenu aria-label="解压文件操作" open={!!selection.menu.value} to={dialog.value ?? root.value} position={selection.menu.value ?? { x: 0, y: 0 }} groups={actions.value} onUpdate:open={open => !open && selection.closeMenu()} />}
        </div>
      </section>
    )
  },
})

export default ExtractContent
