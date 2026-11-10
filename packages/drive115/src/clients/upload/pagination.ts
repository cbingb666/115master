export const MAX_UPLOAD_PAGINATION_PAGES = 100
const PAGINATION_TIMEOUT_MS = 5 * 60 * 1000

export function uploadPaginationSignal(signal?: AbortSignal): AbortSignal {
  const timeout = AbortSignal.timeout(PAGINATION_TIMEOUT_MS)
  return signal ? AbortSignal.any([signal, timeout]) : timeout
}
