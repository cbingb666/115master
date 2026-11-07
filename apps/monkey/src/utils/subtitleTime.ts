/** 字幕最多精确到毫秒；统一比较精度，避免 Native 微秒截断和偏移运算误判台词边界。 */
export function toSubtitleMilliseconds(seconds: number): number {
  return Math.round(seconds * 1000)
}
