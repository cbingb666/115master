/** xgplayer 的网络层和播放层可能分别包装同一个解析错误。 */
export function isUnsupportedMp4Audio(error: unknown): boolean {
  const seen = new Set<object>()
  while (error && typeof error === 'object' && !seen.has(error)) {
    seen.add(error)
    if ('code' in error && error.code === 'MP4_UNSUPPORTED_AUDIO')
      return true
    error = 'originError' in error ? error.originError : undefined
  }
  return false
}
