import type { Api } from '@115master/drive115'

type DownloadResult = Api.VideoApi.Model.DownloadResult

/**
 * 使用 iina 打开网页
 */
export function webLinkIINA(downloadResult: DownloadResult) {
  return `iina://weblink?url=${encodeURIComponent(downloadResult.url.url)}&mpv_http-header-fields=${encodeURIComponent(
    `User-Agent: ${navigator.userAgent.replace(',', '\\,')},Cookie: ${downloadResult.url.auth_cookie?.name}=${downloadResult.url.auth_cookie?.value}`,
  )}`
}
