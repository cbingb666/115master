/** 站外磁力直调只需要 Web 请求以及响应解析，无需导入播放器、种子解析或 Pro API。 */
export { listFiles } from './clients/file/web.ts'
export { addOfflineUrls, offlineDirectory, offlineFields, userAccount } from './clients/offline/web.ts'
export { normalizeResponse, parseJsonResponse } from './core/response.ts'
