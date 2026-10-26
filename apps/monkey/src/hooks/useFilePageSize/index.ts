import { useStorage } from '@vueuse/core'
import { PAGINATION_DEFAULT_PAGE_SIZE } from '@/constants'

/** Drive 与回收站共享每页数量偏好。 */
export function useFilePageSize() {
  return useStorage('115Master_file_page_size', PAGINATION_DEFAULT_PAGE_SIZE)
}
