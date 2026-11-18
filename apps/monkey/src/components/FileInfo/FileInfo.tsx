import type { PropType } from 'vue'
import type { FileInfoState, FileInfoTarget } from './types'
import { Button, scrollbar } from '@115master/ui'
import { format } from '@115master/utils'
import { computed, defineComponent, h, ref } from 'vue'
import { Toast } from '@/components/Toast'
import { formatTime } from '@/components/XPlayer/utils/time'
import { ALL_FILES_LABEL } from '@/constants'
import { I, Icon } from '@/icons'
import { imageExtension } from './image'

const FileInfo = defineComponent({
  name: 'FileInfo',
  props: {
    item: { type: Object as PropType<FileInfoTarget>, required: true },
    state: { type: Object as PropType<FileInfoState>, required: true },
    closable: { type: Boolean, default: false },
  },
  emits: {
    retry: () => true,
    retryVideo: () => true,
    retryImage: () => true,
    close: () => true,
    navigate: (_cid: string) => true,
  },
  setup(props, { emit }) {
    const folder = computed(() => (props.state.data?.file_category ?? props.item.fc) === 0)
    const image = computed(() => folder.value ? undefined : props.state.image)
    const notice = ref<{ id: number, type: 'success' | 'error', content: string }>()
    let sequence = 0
    const name = computed(() => props.state.data?.file_name || props.item.n)
    const fileType = computed(() => {
      if (folder.value)
        return '文件夹'
      if (image.value) {
        const extension = imageExtension(props.item)
        return extension ? `${extension === 'jpg' ? 'JPEG' : extension.toUpperCase()} 图片` : '图片'
      }
      return props.item.ico ? `${props.item.ico.toUpperCase()} 文件` : '文件'
    })
    const locationPaths = computed(() => props.state.data?.paths?.filter(path => path.file_id !== '0') ?? [])
    const location = computed(() => {
      const paths = props.state.data?.paths
      if (!paths?.length)
        return
      return `/${locationPaths.value.map(path => path.file_name).join('/')}`
    })
    const fullpath = computed(() => location.value === undefined ? undefined : `${location.value.replace(/\/$/, '')}/${name.value}`)
    const imageSize = computed(() => {
      const { width, height } = image.value?.data ?? {}
      return [width, height].every(value => Number.isFinite(value) && Number(value) > 0) ? `${width} × ${height} px` : undefined
    })
    const size = computed(() => {
      const data = props.state.data
      const bytes = data?.file_size
      if (bytes !== undefined && String(bytes).trim() && Number.isFinite(Number(bytes)) && Number(bytes) >= 0)
        return Number(bytes) === 0 ? '0 B（0 字节）' : `${format.fileSize(Number(bytes))}（${bytes} 字节）`
      return data?.size || undefined
    })

    function count(value?: number | string) {
      return value !== undefined && String(value).trim() && Number.isFinite(Number(value)) && Number(value) >= 0 ? String(value) : undefined
    }

    const rows = computed(() => {
      const data = props.state.data
      const video = props.state.video
      const duration = count(video?.data?.play_long)
      const width = count(video?.data?.width)
      const height = count(video?.data?.height)
      const baseRows: { label: string, value?: string, copy?: string }[] = [
        { label: '名称', value: name.value, copy: '名称' },
        { label: '类型', value: fileType.value },
      ]
      if (!data)
        return baseRows
      return [
        ...baseRows,
        ...(image.value
          ? [{
              label: '像素尺寸',
              value: image.value.loading ? '读取中…' : imageSize.value,
            }]
          : []),
        { label: '大小', value: size.value },
        ...(!folder.value && video
          ? [
              { label: '视频时长', value: video.loading ? '读取中…' : duration === undefined ? undefined : formatTime(Number(duration)) },
              { label: '分辨率', value: video.loading ? '读取中…' : Number(width) > 0 && Number(height) > 0 ? `${Number(width)} × ${Number(height)}` : undefined },
            ]
          : []),
        { label: '所在位置', value: location.value },
        { label: '完整路径', value: fullpath.value, copy: '完整路径' },
        ...(folder.value
          ? [
              { label: '文件数', value: count(data.count) },
              { label: '文件夹数', value: count(data.folder_count) },
            ]
          : []),
        { label: '创建时间', value: format.dateTime(data.ptime) || undefined },
        { label: '修改时间', value: format.dateTime(data.utime) || undefined },
        { label: '上次打开时间', value: format.dateTime(data.open_time) || undefined },
        { label: folder.value ? '文件夹 ID' : '文件 ID', value: props.item.id, copy: 'ID' },
        { label: '提取码', value: data.pick_code || undefined, copy: '提取码' },
        ...(!folder.value ? [{ label: 'SHA1', value: data.sha1 || data.sha || undefined, copy: ' SHA1' }] : []),
      ]
    })

    async function copy(label: string, value: string) {
      try {
        await navigator.clipboard.writeText(value)
        notice.value = { id: ++sequence, type: 'success', content: `已复制${label}` }
      }
      catch {
        notice.value = { id: ++sequence, type: 'error', content: '复制失败，请手动选择文本复制' }
      }
    }

    return () => (
      <>
        {props.closable && <Button class="ui-z-cover absolute top-4 right-4" variant="ghost" shape="circle" size="sm" aria-label="关闭" title="关闭" onClick={() => emit('close')}><Icon name={I.CLOSE} aria-hidden="true" /></Button>}
        <section aria-label="文件属性" aria-busy={props.state.loading || props.state.video?.loading || image.value?.loading} class={[scrollbar('sm'), props.closable && 'scroll-pt-20 scroll-pb-5 px-5 pt-20 pb-5 [--ui-scrollbar-track-inset-end:1.25rem] [--ui-scrollbar-track-inset-start:5rem]', 'h-[min(42rem,80dvh)] min-w-0 space-y-4 overflow-x-hidden overflow-y-auto overscroll-contain [scrollbar-gutter:stable]']}>
          <dl class="divide-base-content/10 divide-y text-sm">
            {rows.value.map(row => (
              <div key={row.label} class="group/info grid min-w-0 grid-cols-[5.5rem_minmax(0,1fr)] gap-x-3 py-3">
                <dt class="ui-text-muted pt-1">{row.label}</dt>
                <dd class="min-w-0 py-1 wrap-anywhere">
                  {row.label === '所在位置' && location.value !== undefined
                    ? (
                        <span data-app-file-info-field={row.label}>
                          <button type="button" class="link" aria-label={`进入${ALL_FILES_LABEL}`} onClick={() => emit('navigate', '0')}>/</button>
                          {locationPaths.value.map((path, index) => (
                            <span key={path.file_id}>
                              {index > 0 && '/'}
                              <button type="button" dir="auto" class="link app-file-name-wrap max-w-full text-start" onClick={() => emit('navigate', path.file_id)}>{path.file_name}</button>
                            </span>
                          ))}
                        </span>
                      )
                    : <span data-app-file-info-field={row.label} dir="auto" class="app-file-name-wrap">{row.value ?? '未知'}</span>}
                  {row.copy && row.value && (
                    <Button class="pointer-events-none ml-2 align-middle opacity-0 group-hover/info:pointer-events-auto group-hover/info:opacity-100 focus-visible:pointer-events-auto focus-visible:opacity-100 [@media(hover:none)]:pointer-events-auto [@media(hover:none)]:opacity-100" size="xs" variant="ghost" shape="circle" aria-label={`复制${row.copy}`} onClick={() => copy(row.copy!, row.value!)}>
                      <Icon name={I.COPY} size="sm" class="ui-text-muted" aria-hidden="true" />
                    </Button>
                  )}
                </dd>
              </div>
            ))}
          </dl>
          {props.state.loading && <p role="status" class="ui-text-muted text-sm">{folder.value ? '正在读取文件夹信息与统计…' : '正在读取文件信息…'}</p>}
          {props.state.error && (
            <div class="space-y-3">
              <p role="alert" class="text-error text-sm break-words">{props.state.error}</p>
              <Button size="sm" variant="soft" aria-label="重试读取信息" onClick={() => emit('retry')}>重试</Button>
            </div>
          )}
          {!folder.value && props.state.video?.loading && <p role="status" class="ui-text-muted text-sm">正在读取视频信息…</p>}
          {!folder.value && props.state.video?.error && (
            <div class="space-y-3">
              <p role="alert" class="text-error text-sm break-words">{props.state.video.error}</p>
              <Button size="sm" variant="soft" aria-label="重试读取视频信息" onClick={() => emit('retryVideo')}>重试视频信息</Button>
            </div>
          )}
          {image.value?.loading && <p role="status" class="ui-text-muted text-sm">正在读取图片信息…</p>}
          {image.value?.error && (
            <div class="space-y-3">
              <p role="alert" class="text-error text-sm break-words">{image.value.error}</p>
              <Button size="sm" variant="soft" aria-label="重试读取图片信息" onClick={() => emit('retryImage')}>重试图片信息</Button>
            </div>
          )}
          {notice.value && (
            <div class="ui-z-toast pointer-events-none fixed top-4 right-16 max-w-[calc(100%-12rem)]">
              {h(Toast, {
                key: notice.value.id,
                id: String(notice.value.id),
                type: notice.value.type,
                content: notice.value.content,
                closable: false,
                compact: true,
                onClose: () => notice.value = undefined,
                ...({ 'role': 'status', 'aria-label': '复制结果', 'aria-live': 'polite' } as Record<string, string>),
              })}
            </div>
          )}
        </section>
      </>
    )
  },
})

export default FileInfo
