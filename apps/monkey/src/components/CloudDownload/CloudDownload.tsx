import type { Share } from '@115master/drive115'
import type { PropType } from 'vue'
import { scrollbar } from '@115master/ui'
import { useAsyncState } from '@vueuse/core'
import { computed, defineComponent, ref, useTemplateRef, watch } from 'vue'
import FileItemThumbnail from '@/components/FileItem/FileItemThumbnail'
import { I, Icon } from '@/icons'
import { useOfflineQuotaPackageInfoStore } from '@/store/offlineQuotaPackageInfo'
import { actressFaceDB } from '@/utils/actressFaceDB'

const CloudDownload = defineComponent({
  name: 'CloudDownload',

  props: {
    inputValue: {
      type: String,
      required: true,
    },
    path: {
      type: Array as PropType<Partial<Share.Entity.PathItem>[]>,
      required: true,
    },
    onInput: {
      type: Function as PropType<(value: string) => void>,
      required: true,
    },
    onSelectDirectory: {
      type: Function as PropType<() => void>,
      required: true,
    },
    onSelectPath: {
      type: Function as PropType<(fileId: string, fileName: string, path?: Share.Entity.PathItem[]) => void>,
      required: true,
    },
  },
  setup(props) {
    const quotaStore = useOfflineQuotaPackageInfoStore()

    const textareaRef = useTemplateRef<HTMLTextAreaElement>('textareaRef')
    const message = ref('')
    const reading = ref(false)

    async function paste() {
      if (reading.value)
        return
      reading.value = true
      message.value = ''
      try {
        const text = await navigator.clipboard.readText()
        if (!text.trim()) {
          message.value = '剪贴板中没有文本'
          return
        }
        const links = text.split(/\s+/).filter(value => /^(?:https?:\/\/|ftp:\/\/|magnet:\?|ed2k:\/\/).+/i.test(value))
        if (links.length === 0) {
          message.value = '未识别到支持的下载链接'
          return
        }
        const existing = new Set(props.inputValue.split('\n').map(value => value.trim()).filter(Boolean))
        const added = links.filter((value) => {
          if (existing.has(value))
            return false
          existing.add(value)
          return true
        })
        if (added.length > 0)
          props.onInput([props.inputValue, ...added].filter(Boolean).join('\n'))
      }
      catch {
        message.value = '无法读取剪贴板，请在输入框内粘贴（⌘V / Ctrl+V）'
        textareaRef.value?.focus()
      }
      finally {
        reading.value = false
      }
    }

    const pathParts = computed(() => {
      const [restPath, lastPath] = [props.path.slice(0, -1), props.path[props.path.length - 1]]
      return {
        restPath,
        lastPath,
      }
    })

    /** 异步获取女演员封面 */
    const actressAsyncState = useAsyncState(async () => {
      const last = pathParts.value.lastPath
      if (!last?.name) {
        return null
      }
      await actressFaceDB.init()
      const actress = await actressFaceDB.findActress(last.name.trim())
      return actress as { url: string } | null
    }, null, {
      immediate: true,
    })

    /** 监听路径变化，重新获取女演员封面 */
    watch(() => pathParts.value.lastPath?.name, () => {
      actressAsyncState.execute()
    })

    const thumbnailData = computed(() => {
      const last = pathParts.value.lastPath
      if (!last)
        return null

      /** 使用完整的文件夹信息，如果没有则使用基础信息 */
      const data = {
        n: last.name || '',
        cid: last.cid || '',
        fc: 0 as const,
        iv: 0,
      } as Share.Entity.FilesItem

      return {
        data,
        isFolder: true,
        isVideo: false,
        actressUrl: actressAsyncState.isReady.value && actressAsyncState.state.value?.url ? actressAsyncState.state.value.url : undefined,
        hasImagePreview: false,
      }
    })

    watch(textareaRef, () => {
      if (textareaRef.value) {
        setTimeout(() => {
          textareaRef.value?.focus()
        }, 100)
      }
    })

    return () => (
      <div class="flex flex-col gap-8">
        <div class="flex flex-col">
          {/* 链接输入区域 */}
          <div>
            <div class="mb-2 flex items-center justify-between gap-2">
              <span class="font-medium">下载链接</span>
              <button type="button" class="btn btn-ghost btn-sm" disabled={reading.value} aria-busy={reading.value} onClick={paste}>
                {reading.value ? '读取中…' : props.inputValue.trim() ? '从剪贴板追加' : '从剪贴板粘贴'}
              </button>
            </div>
            <textarea
              ref="textareaRef"
              aria-label="下载链接"
              class={[...scrollbar(), 'textarea textarea-md textarea-ghost bg-base-content/10 w-full']}
              autofocus
              placeholder="支持HTTP、HTTPS、FTP、磁力链和电驴链接，换行可添加多个"
              rows={5}
              value={props.inputValue}
              onInput={(e) => {
                message.value = ''
                props.onInput((e.target as HTMLTextAreaElement).value)
              }}
            />
            <div role="status" class={message.value ? 'text-base-content/60 mt-2 text-sm' : ''}>{message.value}</div>
          </div>

          {/* 配额信息 */}
          <div class="text-base-content/60 mt-2 flex items-center gap-2 text-sm">
            本月配额：剩
            {quotaStore.state?.surplus}
            /总
            {quotaStore.state?.count}
            个
            <a
              class="link link-primary"
              href="https://vip.115.com/?c=601"
              target="_blank"
            >
              购买配额
            </a>
          </div>
        </div>

        {/* 保存目录显示和选择 */}
        <div class="flex flex-col gap-3">
          <h3 class="text-lg font-medium">保存到</h3>

          {/* 当前选中的路径 */}
          <button
            aria-label={`选择保存目录，当前：${pathParts.value.lastPath?.name ?? '未选择'}`}
            class="bg-base-content/5 hover:bg-base-content/10 focus-visible:outline-primary flex w-full cursor-pointer items-center gap-3 rounded-xl px-3 py-2 text-left transition-colors ease-[var(--ui-ease-standard)] focus:outline-none focus-visible:outline-2 focus-visible:outline-offset-2"
            type="button"
            onClick={props.onSelectDirectory}
          >
            <div class="size-14 shrink-0">
              {thumbnailData.value && (
                <FileItemThumbnail
                  {...thumbnailData.value}
                />
              )}
            </div>
            <div class="flex min-w-0 flex-1 flex-col">
              <span class="text-md font-medium">{pathParts.value.lastPath?.name}</span>
              <span class="text-base-content/30 truncate text-sm">
                {pathParts.value.restPath.map((p, i) => i === 0 ? [p.name] : [' / ', p.name])}
              </span>
            </div>
            <Icon
              class="text-base-content/40 shrink-0"
              name={I.RIGHT}
              size="sm"
            />
          </button>
        </div>
      </div>
    )
  },
})

export default CloudDownload
