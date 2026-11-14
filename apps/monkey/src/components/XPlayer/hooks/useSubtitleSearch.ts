import type { Subtitle, XPlayerProps } from '../types'
import { onScopeDispose, shallowRef } from 'vue'
import { preferReadableVariants } from '@/utils/subtitleIntegrity'

/** 搜索现场属于当前视频，离开页面只停止请求，不清除已获得的结果。 */
export function useSubtitleSearch(getSearch: () => XPlayerProps['onSubtitleSearch'], initialKeyword = '') {
  const keyword = shallowRef(initialKeyword)
  const searchedKeyword = shallowRef('')
  const results = shallowRef<Subtitle[]>([])
  const failedSources = shallowRef<string[]>([])
  const error = shallowRef<string | null>(null)
  const loading = shallowRef(false)
  const stopped = shallowRef(false)
  const scrollTop = shallowRef(0)
  let request: AbortController | undefined

  function cancel() {
    request?.abort()
    request = undefined
    if (loading.value)
      stopped.value = true
    loading.value = false
  }

  function reset(initialKeyword = '') {
    cancel()
    keyword.value = initialKeyword
    searchedKeyword.value = ''
    results.value = []
    failedSources.value = []
    error.value = null
    stopped.value = false
    scrollTop.value = 0
  }

  async function run() {
    const search = getSearch()
    const query = keyword.value.trim()
    if (!search || !query)
      return
    cancel()
    const controller = new AbortController()
    request = controller
    if (searchedKeyword.value !== query) {
      results.value = []
      scrollTop.value = 0
    }
    searchedKeyword.value = query
    failedSources.value = []
    error.value = null
    loading.value = true
    stopped.value = false
    try {
      const result = await search(query, controller.signal)
      if (controller.signal.aborted)
        return
      results.value = preferReadableVariants([...new Map([...results.value, ...result.subtitles].map(item => [item.id, item])).values()])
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
  return { keyword, searchedKeyword, results, failedSources, error, loading, stopped, scrollTop, run, cancel, reset }
}
