import type { Share } from '@115master/drive115'
import type { PropType } from 'vue'
import { Core } from '@115master/drive115'
import { Button } from '@115master/ui'
import { defineComponent, onBeforeUnmount, onMounted, ref } from 'vue'

interface DownloadRow {
  item: Share.Entity.FileItem
  message: string
  failed: boolean
}

const FileDownload = defineComponent({
  name: 'FileDownload',
  props: {
    items: { type: Array as PropType<readonly Share.Entity.FileItem[]>, required: true },
    skipped: Number,
    signal: Object as PropType<AbortSignal>,
    download: { type: Function as PropType<(item: Share.Entity.FileItem, signal: AbortSignal) => Promise<void>>, required: true },
  },
  setup(props) {
    const controller = new AbortController()
    const rows = ref<DownloadRow[]>(props.items.map(item => ({ item, message: '等待获取下载链接', failed: false })))
    const busy = ref(false)

    function stopped() {
      return controller.signal.aborted || props.signal?.aborted
    }

    async function run(items: DownloadRow[]) {
      if (busy.value || stopped())
        return
      busy.value = true
      try {
        for (const row of items) {
          if (stopped())
            return
          row.failed = false
          row.message = '正在获取下载链接'
          try {
            await props.download(row.item, controller.signal)
            if (stopped())
              return
            row.message = '已交给浏览器'
          }
          catch (error) {
            if (stopped())
              return
            row.failed = true
            row.message = error instanceof Error ? error.message : '下载失败，请重试'
            const action = error instanceof Core.Drive115Error ? error.action : 'none'
            if (action === 'verify' || action === 'relogin') {
              row.message = action === 'verify' ? '请完成安全验证后重试' : '请重新登录后重试'
              items.slice(items.indexOf(row) + 1).forEach((waiting) => {
                waiting.failed = true
                waiting.message = row.message
              })
              return
            }
          }
        }
      }
      finally {
        busy.value = false
      }
    }

    onMounted(() => run(rows.value))
    onBeforeUnmount(() => controller.abort())

    return () => (
      <div class="space-y-4">
        <p class="text-base-content/70 text-sm">下载进度请在浏览器的下载列表中查看。关闭窗口将停止尚未发起的下载。</p>
        {!!props.skipped && (
          <p class="text-base-content/70 text-sm">
            {`已跳过 ${props.skipped} 个文件夹，暂不支持文件夹下载。`}
          </p>
        )}
        <ul class="divide-base-content/10 divide-y" aria-label="下载文件" aria-busy={busy.value}>
          {rows.value.map(row => (
            <li key={row.item.fid} class="flex items-center gap-3 py-3">
              <div class="min-w-0 flex-1">
                <p dir="auto" class="app-file-name-wrap text-sm font-medium">{row.item.n}</p>
                <p role="status" class="text-base-content/70 mt-1 text-sm">{row.message}</p>
              </div>
              {row.failed && <Button size="sm" variant="soft" aria-label={`重试下载 ${row.item.n}`} disabled={busy.value} onClick={() => run([row])}>重试</Button>}
            </li>
          ))}
        </ul>
        {rows.value.some(row => row.failed) && <Button size="sm" variant="soft" disabled={busy.value} onClick={() => run(rows.value.filter(row => row.failed))}>重试未完成项</Button>}
      </div>
    )
  },
})

export default FileDownload
