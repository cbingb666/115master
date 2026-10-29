import type { Subtitle, XPlayerProps } from '../types'
import { onScopeDispose, shallowRef } from 'vue'

/** 每个搜索页面拥有独立结果，不修改当前播放字幕。 */
export function useSubtitleSearch(getSearch: () => XPlayerProps['onSubtitleSearch'], initialKeyword = '') {
  const keyword = shallowRef(initialKeyword)
  const searchedKeyword = shallowRef('')
  const results = shallowRef<Subtitle[]>([])
  const failedSources = shallowRef<string[]>([])
  const error = shallowRef<string | null>(null)
  const loading = shallowRef(false)
  const stopped = shallowRef(false)
  let request: AbortController | undefined

  function cancel() {
    request?.abort()
    request = undefined
    stopped.value = loading.value
    loading.value = false
  }

  async function run() {
    const search = getSearch()
    const query = keyword.value.trim()
    if (!search || !query)
      return
    cancel()
    const controller = new AbortController()
    request = controller
    if (searchedKeyword.value !== query)
      results.value = []
    searchedKeyword.value = query
    failedSources.value = []
    error.value = null
    loading.value = true
    stopped.value = false
    try {
      const result = await search(query, controller.signal)
      if (controller.signal.aborted)
        return
      results.value = [...new Map([...results.value, ...result.subtitles].map(item => [item.id, item])).values()]
      failedSources.value = result.failedSources
    }
    catch {
      if (!controller.signal.aborted)
        error.value = '搜索暂时不可用，请检查网络后重试'
    }
    finally {
      if (request === controller) {
        request = undefined
        loading.value = false
      }
    }
  }

  onScopeDispose(cancel)
  return { keyword, searchedKeyword, results, failedSources, error, loading, stopped, run, cancel }
}
