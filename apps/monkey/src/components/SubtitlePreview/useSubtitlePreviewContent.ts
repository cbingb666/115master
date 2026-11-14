import type { Ref } from 'vue'
import type { SubtitlePreviewItem, SubtitlePreviewLoader } from './types'
import type { SubtitleTextIntegrity } from '@/components/XPlayer/types'
import { onScopeDispose, shallowRef, watch } from 'vue'
import { decodeSubtitleText } from '@/utils/encoding'
import { inspectSubtitleText } from '@/utils/subtitleIntegrity'

export function useSubtitlePreviewContent(
  item: Readonly<Ref<SubtitlePreviewItem | undefined>>,
  load: () => SubtitlePreviewLoader,
) {
  const text = shallowRef('')
  const blob = shallowRef<Blob>()
  const loading = shallowRef(false)
  const error = shallowRef<string>()
  const textIntegrity = shallowRef<SubtitleTextIntegrity>()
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
    textIntegrity.value = undefined
    loading.value = true
    try {
      const target = item.value
      if (!target) {
        error.value = '未找到此字幕，请重新选择'
        return
      }
      const raw = await load()(target.id, signal)
      if (signal.aborted)
        return
      if (raw.size > 10 * 1024 * 1024) {
        blob.value = raw
        error.value = '字幕文件超过 10 MB，请下载后查看'
        return
      }
      const content = (await decodeSubtitleText(raw)).replace(/^\uFEFF/, '')
      if (current !== revision || signal.aborted)
        return
      text.value = content
      blob.value = raw
      textIntegrity.value = inspectSubtitleText(content, target.format)
    }
    catch {
      if (current === revision && !signal.aborted)
        error.value = '字幕加载失败，请重试'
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

  return { text, blob, loading, error, textIntegrity, reload }
}
