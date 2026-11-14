import type { Share } from '@115master/drive115'
import type { MaybeRefOrGetter } from 'vue'
import type { SubtitlePreviewItem } from '@/components/SubtitlePreview'
import { computed, onScopeDispose, shallowRef, toValue, watch } from 'vue'
import { drive115 } from '@/utils/drive115Instance'
import { getFilesItemId, getSubtitleFileFormat } from '@/utils/filesItem'
import { GMRequestInstance } from '@/utils/request/gmRequest'

/** 字幕预览属于当前文件页访问，不改变目录、列表或选择。 */
export function useDriveSubtitlePreview(options: {
  items: MaybeRefOrGetter<Share.Entity.FilesItem[]>
  active: MaybeRefOrGetter<boolean>
}) {
  const previewId = shallowRef<string>()
  let opener: HTMLElement | undefined
  const files = computed(() => toValue(options.items).filter(item => getSubtitleFileFormat(item)))
  const items = computed<SubtitlePreviewItem[]>(() => files.value.map(item => ({
    id: getFilesItemId(item),
    label: item.n,
    format: getSubtitleFileFormat(item)!,
    source: '115',
  })))

  function open(item: Share.Entity.FilesItem) {
    if (!getSubtitleFileFormat(item) || !toValue(options.active))
      return false
    if (typeof document !== 'undefined' && document.activeElement instanceof HTMLElement
      && !document.activeElement.closest('[data-app-subtitle-preview]')) {
      opener = document.activeElement
    }
    previewId.value = getFilesItemId(item)
    return true
  }

  function close(restoreFocus = true) {
    previewId.value = undefined
    if (restoreFocus && opener?.isConnected && !opener.closest('[inert]'))
      opener.focus({ preventScroll: true })
    opener = undefined
  }

  async function load(id: string, signal: AbortSignal): Promise<Blob> {
    signal.throwIfAborted()
    const item = files.value.find(item => getFilesItemId(item) === id)
    if (!item)
      throw new Error('未找到字幕文件，请重新打开')
    if (!item.pc.trim())
      throw new Error('缺少文件提取码，请刷新文件列表后重试')
    const result = await drive115.video.getFileDownloadUrl(item.pc)
    signal.throwIfAborted()
    const href = result.url.url
    if (!URL.canParse(href) || !['http:', 'https:'].includes(new URL(href).protocol))
      throw new Error('字幕链接无效，请重试')
    const response = await GMRequestInstance.get(href, { signal, responseType: 'arraybuffer', redirect: 'follow' })
    signal.throwIfAborted()
    if (!response.ok)
      throw new Error(`字幕加载失败（${response.status}），请重试`)
    const bytes = await response.arrayBuffer()
    signal.throwIfAborted()
    return new Blob([bytes], { type: response.headers.get('content-type') ?? '' })
  }

  watch(() => toValue(options.active), (active) => {
    if (!active)
      close(false)
  }, { flush: 'sync' })
  watch(items, (items) => {
    if (previewId.value && !items.some(item => item.id === previewId.value))
      close(false)
  }, { flush: 'sync' })
  onScopeDispose(() => {
    opener = undefined
  })

  return { items, previewId, open, close, load }
}
