import type { PropType } from 'vue'
import type { TorrentDownloadState } from '@/hooks/useDriveAction/useTorrentDownload'
import { Button, Input, Loading } from '@115master/ui'
import { format } from '@115master/utils'
import { useElementSize } from '@vueuse/core'
import { computed, defineComponent, ref, watchEffect } from 'vue'
import FileIcon from '@/components/FileIcon/FileIcon'
import { appearance } from '@/components/FileItem/appearance'
import FileName from '@/components/FileName'
import FilePathSummary from '@/components/FilePath/FilePathSummary'
import { I, Icon } from '@/icons'

const TorrentDownload = defineComponent({
  name: 'TorrentDownload',
  props: {
    state: { type: Object as PropType<TorrentDownloadState>, required: true },
    disabled: { type: Boolean, default: false },
  },
  emits: {
    select: (_file: File) => true,
    remove: () => true,
    prepare: () => true,
    selection: (_indices: number[]) => true,
    name: (_value: string) => true,
  },
  setup(props, { emit }) {
    const picker = ref<HTMLInputElement>()
    const heading = ref<HTMLElement>()
    const { height: headingHeight } = useElementSize(heading, undefined, { box: 'border-box' })
    watchEffect((onCleanup) => {
      const height = headingHeight.value
      const content = heading.value?.closest<HTMLElement>('.ui-dialog__content')
      if (!content || height <= 0)
        return

      content.style.setProperty('--torrent-heading-height', `${height}px`)
      onCleanup(() => content.style.removeProperty('--torrent-heading-height'))
    }, { flush: 'post' })
    const files = computed(() => props.state.files.map((file) => {
      const segments = file.path.split(/[/\\]/).filter(Boolean)
      const basename = segments[segments.length - 1] ?? file.path
      const dirSegments = segments.slice(0, -1)
      return {
        ...file,
        basename,
        dirSegments,
        icon: {
          fc: 1 as const,
          iv: /\.(?:mp4|mkv|avi|mov|wmv|flv|webm|m4v|mpg|mpeg|ts|m2ts|rmvb)$/i.test(file.path) ? 1 : 0,
          ico: file.path.match(/\.([^./\\]+)$/)?.[1]?.toLowerCase() ?? '',
        },
      }
    }))

    function select(event: Event) {
      const input = event.target as HTMLInputElement
      const file = input.files?.[0]
      if (file)
        emit('select', file)
      input.value = ''
    }

    function toggle(index: number) {
      emit('selection', props.state.selected.includes(index)
        ? props.state.selected.filter(value => value !== index)
        : [...props.state.selected, index].sort((a, b) => a - b))
    }

    return () => !props.state.filename
      ? (
          <>
            <input ref={picker} class="hidden" type="file" accept=".torrent,application/x-bittorrent" disabled={props.disabled} onChange={select} onCancel={(event: Event) => event.stopPropagation()} />
            <Button
              class="ui-text-muted enabled:hover:text-base-content shrink-0 gap-1.5 px-2 font-normal sm:rounded-lg"
              variant="ghost"
              size="sm"
              disabled={props.disabled}
              onClick={() => picker.value?.click()}
            >
              <Icon name={I.FILE_UPLOAD} size="sm" aria-hidden="true" />
              选择种子文件
            </Button>
          </>
        )
      : (
          <div class="contents">
            <div ref={heading} class={['ui-z-raised sticky top-0 -mb-3 flex flex-col gap-3 pb-3', props.state.files.length ? 'app-cloud-download-torrent-heading' : 'bg-[var(--ui-surface-bg,var(--color-base-100))]']}>
              <div class="app-cloud-download-torrent-settings relative -mb-1.5 flex flex-col gap-3 bg-[var(--ui-surface-bg,var(--color-base-100))] pt-[var(--ui-dialog-inset-start,1.25rem)] pb-1.5">
                <div class="rounded-field flex min-w-0 items-center gap-3 bg-[var(--ui-field-surface)] p-2 sm:rounded-lg sm:p-3">
                  <Icon name={I.DOCUMENT} class="text-primary/80 size-8 shrink-0 drop-shadow-md" size="custom" aria-hidden="true" />
                  <FileName class="flex-1 text-sm font-medium" name={props.state.filename} />
                  <Button class="shrink-0" variant="ghost" size="sm" shape="circle" aria-label="移除种子" title="移除种子" disabled={props.disabled || props.state.phase === 'submitting'} onClick={() => emit('remove')}><Icon name={I.CLOSE} size="sm" /></Button>
                </div>
                {!!props.state.files.length && (
                  <label class="flex flex-col gap-2">
                    <span class="font-medium">下载文件夹名称</span>
                    <Input class="app-field-soft w-full" value={props.state.savepath} disabled={props.disabled || props.state.phase === 'submitting'} onInput={event => emit('name', (event.target as HTMLInputElement).value)} />
                  </label>
                )}
              </div>
              {!!props.state.files.length && (
                <div class="flex flex-wrap items-center justify-between gap-2">
                  <span role="status" class="text-base-content/70 text-sm tabular-nums">{`已选 ${props.state.selected.length} / ${props.state.files.length} 个文件`}</span>
                  <div class="flex gap-2">
                    <Button class="sm:rounded-lg" variant="ghost" size="sm" disabled={props.disabled || props.state.phase === 'submitting'} onClick={() => emit('selection', props.state.files.map((_, index) => index))}>全选</Button>
                    <Button class="sm:rounded-lg" variant="ghost" size="sm" disabled={props.disabled || props.state.phase === 'submitting'} onClick={() => emit('selection', [])}>清空</Button>
                  </div>
                </div>
              )}
            </div>
            {(props.state.phase === 'uploading' || props.state.phase === 'parsing') && (
              <div class="flex justify-center py-2">
                <Loading
                  variant="spinner"
                  size="sm"
                  layout="inline"
                  tone="primary"
                  label={props.state.phase === 'uploading' ? '正在上传种子…' : '正在解析种子…'}
                />
              </div>
            )}
            {props.state.phase === 'prepare-error' && <button type="button" class="btn btn-primary self-start" disabled={props.disabled} onClick={() => emit('prepare')}>{props.state.uploaded ? '重新解析' : '重试上传'}</button>}
            {!!props.state.files.length && (
              <ul class="flex flex-col gap-0.5" aria-label="种子文件列表">
                {files.value.map((file, index) => (
                  <li key={index}>
                    <label class={[appearance, 'min-h-16 cursor-pointer items-center! gap-3 px-4 sm:px-6']} data-view-type="list" data-checked={props.state.selected.includes(index)} data-stripe={index % 2 ? 'even' : 'odd'}>
                      <input type="checkbox" class="checkbox checkbox-sm checkbox-primary shrink-0 scroll-mt-[max(0px,calc(var(--torrent-heading-height,0px)-var(--ui-dialog-inset-start,1.25rem)))]" aria-label={`下载 ${file.path}`} checked={props.state.selected.includes(index)} disabled={props.disabled || props.state.phase === 'submitting'} onChange={() => toggle(index)} />
                      <span class="pointer-events-none flex size-14 shrink-0 items-center justify-center" aria-hidden="true">
                        <span class="size-12"><FileIcon data={file.icon} fill /></span>
                      </span>
                      <span class="flex min-w-0 flex-1 flex-col gap-0.5 sm:flex-row sm:items-center sm:gap-4">
                        <span class="flex min-w-0 flex-1 flex-col gap-0.5">
                          <FileName class="text-sm" name={file.basename} />
                          {file.dirSegments.length > 0 && (
                            <FilePathSummary class="ui-text-muted text-xs" segments={file.dirSegments} />
                          )}
                        </span>
                        <span class="app-font-file-size ui-text-muted shrink-0 text-xs whitespace-nowrap sm:w-20 sm:text-right">{format.fileSize(file.size)}</span>
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )
  },
})

export default TorrentDownload
