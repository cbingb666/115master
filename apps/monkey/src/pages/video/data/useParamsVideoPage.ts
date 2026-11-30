import { computed, ref } from 'vue'
import { useRoute } from 'vue-router'

/**
 * 视频页面参数
 */
export function useParamsVideoPage() {
  const route = useRoute('video')

  const pickCode = computed(() => route.params.pickCode)
  const startTime = computed(() => {
    const value = route.query.t
    if (typeof value !== 'string' || !/^\d+$/.test(value))
      return undefined
    const seconds = Number(value)
    return Number.isSafeInteger(seconds) ? seconds : undefined
  })
  /** cid 从文件信息中获取，不再从路由参数中读取 */
  const cid = ref<string>()

  return {
    cid,
    pickCode,
    startTime,
  }
}
