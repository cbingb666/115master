import type { Ref } from 'vue'
import type { SubtitlePreviewItem, SubtitlePreviewLoader } from './types.js'
import { onScopeDispose, shallowRef, watch } from 'vue'
import { DamagedSubtitleError, decodeSubtitleText as defaultDecodeSubtitleText } from '../encoding.js'

export function useSubtitlePreviewContent(
  item: Readonly<Ref<SubtitlePreviewItem | undefined>>,
  load: () => SubtitlePreviewLoader,
  decodeSubtitleText = defaultDecodeSubtitleText,
) {
  const text = shallowRef('')
  const blob = shallowRef<Blob>()
  const loading = shallowRef(false)
  const error = shallowRef<string>()
  let request: AbortController | undefined
  let revision = 0

  async function reload() {
    const current = ++revision
    request?.abort()
    request = new AbortController()
    const { signal } = request
    text.value = ''
    blob.value = undefined
    error.value = undefined
    loading.value = true
    try {
      if (!item.value) {
        error.value = '未找到此字幕，请重新选择'
        return
      }
      const raw = await load()(item.value.id, signal)
      if (signal.aborted)
        return
      blob.value = raw
      if (raw.size > 10 * 1024 * 1024) {
        error.value = '字幕文件超过 10 MB，请下载后查看'
        return
      }
      const content = (await decodeSubtitleText(raw)).replace(/^\uFEFF/, '')
      if (current !== revision || signal.aborted)
        return
      text.value = content
    }
    catch (cause) {
      if (current === revision && !signal.aborted)
        error.value = cause instanceof DamagedSubtitleError ? cause.message : '字幕加载失败，请重试'
    }
    finally {
      if (current === revision)
        loading.value = false
    }
  }

  watch([item, load], reload, { immediate: true })
  onScopeDispose(() => {
    revision++
    request?.abort()
  })

  return { text, blob, loading, error, reload }
}
