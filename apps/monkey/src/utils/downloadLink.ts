/** 离线下载支持的链接；表单提交与剪贴板识别共用同一边界。 */
export function isDownloadLink(value: string): boolean {
  if (/^ed2k:\/\/\|file\|[^|]+\|\d+\|[a-f\d]{32}\|(?:[^|]*\|)*\/$/i.test(value))
    return true
  if (/\s/.test(value))
    return false
  try {
    const url = new URL(value)
    if (/^(?:https?|ftp):\/\//i.test(value))
      return !!url.hostname
    return /^magnet:\?/i.test(value)
      && url.searchParams.getAll('xt').some(topic => /^urn:bt(?:ih|mh):[a-z\d]+$/i.test(topic))
  }
  catch {
    return false
  }
}
