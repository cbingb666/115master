import type { TextareaHandle } from '@115master/ui'
import type { PropType } from 'vue'
import { Button, Textarea } from '@115master/ui'
import { defineComponent, ref, useId, useTemplateRef, watch } from 'vue'
import { I, Icon } from '@/icons'
import { isDownloadLink } from '@/utils/downloadLink'
import './CloudDownload.css'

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
    onInput: {
      type: Function as PropType<(value: string) => void>,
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

    watch(textareaRef, () => {
      if (textareaRef.value) {
        setTimeout(() => {
          textareaRef.value?.focus()
        }, 100)
      }
    })

    return () => (
      <div class={['app-cloud-download flex flex-col gap-4', props.hasTorrent && 'app-cloud-download-with-torrent']}>
        {/* 链接和种子共用同一表单 */}
        {!props.hasTorrent && (
          <div>
            <div class="mb-2 flex flex-wrap items-center gap-2">
              <div class="flex flex-wrap items-center gap-1">
                <span class="shrink-0 font-medium">下载链接</span>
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
              <div class="ms-auto">
                {props.inputValue.trim()
                  ? (
                      <Button
                        class="ui-text-muted enabled:hover:text-base-content px-2 font-normal sm:rounded-lg"
                        variant="ghost"
                        size="sm"
                        disabled={props.disabled || reading.value}
                        onClick={() => {
                          message.value = ''
                          props.onInput('')
                          textareaRef.value?.focus()
                        }}
                      >
                        清空
                      </Button>
                    )
                  : slots.torrent?.()}
              </div>
            </div>
            <Textarea
              ref="textareaRef"
              aria-label="下载链接"
              aria-invalid={!!(message.value || props.error) || undefined}
              aria-describedby={message.value || props.error ? error : undefined}
              class="app-field-soft field-sizing-content min-h-36 w-full resize-none"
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
        {props.hasTorrent && slots.torrent?.()}
      </div>
    )
  },
})

export default CloudDownload
