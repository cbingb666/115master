const MAGNET_PARAMETER = /^([a-z][\w.-]*)=/i
const MAGNET_TOPIC = /^urn(?::|%3a)(?:btih(?::|%3a)(?:[a-f\d]{40}|[a-z2-7]{32})|btmh(?::|%3a)1220[a-f\d]{64})(?![a-z\d])/i
const URI_PARAMETER_VALUE = /^(?:%[a-f\d]{2}|[\w!$'()*+,./:;=?@~[\]-])+/i
/** 兼容以未编码的 Unicode 字符开头的显示名称。 */
const RAW_DISPLAY_NAME = /^(?![\w+.%~-])(?:%[a-f\d]{2}|[\p{L}\p{M}\p{N}+._~-])+/iu

function isTrackerUrl(value: string) {
  try {
    const url = new URL(decodeURIComponent(value))
    return !!url.hostname && /^(?:https?|udp|wss?):$/.test(url.protocol)
  }
  catch {
    return false
  }
}

/** 从正文候选中读取完整磁力地址，保留参数原有顺序和编码。 */
export function getMagnetLinkPrefix(text: string): string | undefined {
  const prefix = /^magnet:\?/i.exec(text)?.[0]
  if (!prefix)
    return undefined

  let offset = prefix.length
  let end = offset
  let hasTopic = false
  while (offset < text.length) {
    const parameter = MAGNET_PARAMETER.exec(text.slice(offset))
    if (!parameter)
      break

    const name = parameter[1].toLowerCase()
    const input = text.slice(offset + parameter[0].length)
    const value = (name === 'xt'
      ? MAGNET_TOPIC.exec(input)
      : (name === 'dn' ? RAW_DISPLAY_NAME.exec(input) : null) ?? URI_PARAMETER_VALUE.exec(input))?.[0]
    if (!value || (name === 'tr' && !isTrackerUrl(value)))
      break

    hasTopic ||= name === 'xt'
    end = offset + parameter[0].length + value.length
    if (text[end] !== '&')
      break
    offset = end + 1
  }

  return hasTopic ? text.slice(0, end) : undefined
}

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
