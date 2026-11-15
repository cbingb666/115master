import type { Share } from '@115master/drive115'
import type { TextareaHandle } from '@115master/ui'
import type { PropType } from 'vue'
import { Button, scrollbar, Textarea } from '@115master/ui'
import { useAsyncState } from '@vueuse/core'
import { computed, defineComponent, ref, useId, useTemplateRef, watch } from 'vue'
import FileItemThumbnail from '@/components/FileItem/FileItemThumbnail'
import FileName from '@/components/FileName'
import { I, Icon } from '@/icons'
import { actressFaceDB } from '@/utils/actressFaceDB'
import { isDownloadLink } from '@/utils/downloadLink'

const CloudDownload = defineComponent({
  name: 'CloudDownload',

  props: {
    disabled: Boolean,
    hasTorrent: Boolean,
    error: {
      type: String,
      default: '',
    },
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
  setup(props, { slots }) {
    const textareaRef = useTemplateRef<TextareaHandle>('textareaRef')
    const message = ref('')
    const reading = ref(false)
    const error = `cloud-download-error-${useId()}`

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
        const links = text.split(/\s+/).filter(isDownloadLink)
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
      <div class="flex h-112 max-h-[calc(100dvh-var(--ui-dialog-inset-start,5rem)-var(--ui-dialog-inset-end,5rem)-2rem)] flex-col gap-4">
        <div class={[...scrollbar(), 'flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto']}>
          {/* 链接和种子共用同一表单 */}
          {!props.hasTorrent && (
            <div>
              <div class="mb-2 flex items-center justify-between gap-2">
                <span class="font-medium">下载链接</span>
                <Button
                  class="ui-text-muted enabled:hover:text-base-content disabled:text-base-content/25 shrink-0 gap-1.5 px-2 font-normal sm:rounded-lg"
                  variant="ghost"
                  size="sm"
                  title={props.inputValue.trim() ? '从剪贴板追加链接' : '从剪贴板粘贴链接'}
                  disabled={props.disabled}
                  loading={reading.value}
                  onClick={paste}
                >
                  {!reading.value && <Icon name={I.PASTE} size="sm" aria-hidden="true" />}
                  {reading.value ? '读取中…' : props.inputValue.trim() ? '追加链接' : '粘贴链接'}
                </Button>
              </div>
              <Textarea
                ref="textareaRef"
                aria-label="下载链接"
                aria-invalid={!!(message.value || props.error) || undefined}
                aria-describedby={message.value || props.error ? error : undefined}
                class={[...scrollbar(), 'app-field-soft w-full resize-none']}
                autofocus
                disabled={props.disabled}
                placeholder="支持HTTP、HTTPS、FTP、磁力链和电驴链接，换行可添加多个"
                rows={5}
                value={props.inputValue}
                onInput={(e) => {
                  message.value = ''
                  props.onInput((e.target as HTMLTextAreaElement).value)
                }}
              />
              {(message.value || props.error) && (
                <div id={error} role="alert" class="text-error mt-2 text-sm">{message.value || props.error}</div>
              )}
            </div>
          )}
          {!props.inputValue.trim() && slots.torrent?.()}
        </div>

        {/* 保存目录显示和选择 */}
        <div class="flex shrink-0 flex-col gap-2">
          <h3 class="font-medium">保存到</h3>

          {/* 当前选中的路径 */}
          <button
            aria-label={`选择保存目录，当前：${pathParts.value.lastPath?.name ?? '未选择'}`}
            class="app-field-choice rounded-field focus-visible:outline-primary flex w-full min-w-0 cursor-pointer items-center gap-3 border-0 p-3 text-left transition-colors ease-[var(--ui-ease-standard)] focus:outline-none focus-visible:outline-2 focus-visible:outline-offset-2 sm:rounded-lg"
            type="button"
            disabled={props.disabled}
            onClick={props.onSelectDirectory}
          >
            <div class="size-10 shrink-0">
              {thumbnailData.value && (
                <FileItemThumbnail
                  {...thumbnailData.value}
                />
              )}
            </div>
            <div class="flex min-w-0 flex-1 flex-col">
              <FileName class="text-sm font-medium" name={pathParts.value.lastPath?.name ?? ''} directory />
              <FileName class="ui-text-muted text-sm" name={pathParts.value.restPath.map(p => p.name).join(' / ')} directory />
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
