import type { PropType } from 'vue'
import type { TorrentDownloadState } from '@/hooks/useDriveAction/useTorrentDownload'
import { Button, Input } from '@115master/ui'
import { format } from '@115master/utils'
import { computed, defineComponent, ref, useId } from 'vue'
import FileIcon from '@/components/FileIcon/FileIcon'
import { appearance } from '@/components/FileItem/appearance'
import FileName from '@/components/FileName'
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
    const id = useId()
    const picker = ref<HTMLInputElement>()
    const files = computed(() => props.state.files.map(file => ({
      ...file,
      icon: {
        fc: 1 as const,
        iv: /\.(?:mp4|mkv|avi|mov|wmv|flv|webm|m4v|mpg|mpeg|ts|m2ts|rmvb)$/i.test(file.path) ? 1 : 0,
        ico: file.path.match(/\.([^./\\]+)$/)?.[1]?.toLowerCase() ?? '',
      },
    })))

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

    return () => (
      <div class="flex flex-col gap-4">
        <div class="flex flex-col gap-2">
          <label for={id} class="font-medium">种子文件</label>
          <input id={id} ref={picker} class="hidden" type="file" accept=".torrent,application/x-bittorrent" disabled={props.disabled || props.state.phase === 'submitting'} onChange={select} onCancel={(event: Event) => event.stopPropagation()} />
          <div class="relative min-w-0">
            <button
              type="button"
              class="app-field-choice rounded-field focus-visible:outline-primary flex w-full min-w-0 cursor-pointer items-center gap-3 border-0 p-3 text-left transition-colors ease-[var(--ui-ease-standard)] focus:outline-none focus-visible:outline-2 focus-visible:outline-offset-2 sm:rounded-lg"
              aria-label={props.state.filename ? '更换种子文件' : '选择种子文件'}
              disabled={props.disabled || props.state.phase === 'submitting'}
              onClick={() => picker.value?.click()}
            >
              <span class="text-primary/80 flex size-10 shrink-0 items-center justify-center" aria-hidden="true">
                <Icon name={props.state.filename ? I.DOCUMENT : I.FILE_UPLOAD} class="size-10 drop-shadow-md" size="custom" />
              </span>
              {props.state.filename
                ? <FileName class="flex-1 text-sm font-medium" name={props.state.filename} aria-live="polite" />
                : <span class="min-w-0 flex-1 text-sm font-medium" aria-live="polite">选择 .torrent 文件</span>}
              {props.state.filename && <span class="size-8 shrink-0" aria-hidden="true" />}
              <Icon class="text-base-content/40 shrink-0" name={I.RIGHT} size="sm" />
            </button>
            {props.state.filename && <Button class="absolute top-1/2 right-10 -translate-y-1/2" variant="ghost" size="sm" shape="circle" aria-label="移除种子" title="移除种子" disabled={props.disabled || props.state.phase === 'submitting'} onClick={() => emit('remove')}><Icon name={I.CLOSE} size="sm" /></Button>}
          </div>
        </div>
        {(props.state.phase === 'uploading' || props.state.phase === 'parsing') && <div class="text-primary flex justify-center py-2" role="status" aria-live="polite" aria-label={props.state.phase === 'uploading' ? '正在上传种子' : '正在解析种子'}><span class="loading loading-spinner loading-sm" aria-hidden="true" /></div>}
        {props.state.phase !== 'uploading' && props.state.phase !== 'parsing' && props.state.filename && props.state.error && !props.state.files.length && <button type="button" class="btn btn-primary self-start" disabled={props.disabled} onClick={() => emit('prepare')}>{props.state.uploaded ? '重新解析' : '重试上传'}</button>}
        {!!props.state.files.length && (
          <>
            <label class="flex flex-col gap-2">
              <span class="font-medium">下载文件夹名称</span>
              <Input class="app-field-soft w-full" value={props.state.savepath} disabled={props.disabled || props.state.phase === 'submitting'} onInput={event => emit('name', (event.target as HTMLInputElement).value)} />
            </label>
            <div class="flex flex-wrap items-center justify-between gap-2">
              <span role="status" class="text-base-content/70 text-sm tabular-nums">{`已选 ${props.state.selected.length} / ${props.state.files.length} 个文件`}</span>
              <div class="flex gap-2">
                <Button class="sm:rounded-lg" variant="ghost" size="sm" disabled={props.disabled || props.state.phase === 'submitting'} onClick={() => emit('selection', props.state.files.map((_, index) => index))}>全选</Button>
                <Button class="sm:rounded-lg" variant="ghost" size="sm" disabled={props.disabled || props.state.phase === 'submitting'} onClick={() => emit('selection', [])}>清空</Button>
              </div>
            </div>
            <div class="border-base-content/10 max-h-72 overflow-y-auto rounded-lg border">
              {files.value.map((file, index) => (
                <label key={index} class={[appearance, 'cursor-pointer items-center! gap-3 px-3 py-2']} data-view-type="list" data-checked={props.state.selected.includes(index)} data-stripe={index % 2 ? 'even' : 'odd'}>
                  <input type="checkbox" class="checkbox checkbox-sm checked:bg-primary checked:text-primary-content checked:border-primary shrink-0" aria-label={`下载 ${file.path}`} checked={props.state.selected.includes(index)} disabled={props.disabled || props.state.phase === 'submitting'} onChange={() => toggle(index)} />
                  <span class="pointer-events-none size-10 shrink-0" aria-hidden="true"><FileIcon data={file.icon} fill /></span>
                  <span class="flex min-w-0 flex-1 flex-col gap-0.5 sm:flex-row sm:items-center sm:gap-4">
                    <FileName class="flex-1 text-sm" name={file.path} />
                    <span class="text-base-content/60 shrink-0 text-xs tabular-nums sm:text-sm">{format.fileSize(file.size)}</span>
                  </span>
                </label>
              ))}
            </div>
          </>
        )}
        {props.state.error && <p role="alert" class="text-error text-sm">{props.state.error}</p>}
      </div>
    )
  },
})

export default TorrentDownload
