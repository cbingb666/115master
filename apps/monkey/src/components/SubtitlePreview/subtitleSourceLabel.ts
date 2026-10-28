const sourceLabels: Record<string, string> = {
  'Built-in': '115 提供',
  'Upload': '网盘字幕',
  'Thunder': '迅雷',
}

export function subtitleSourceLabel(source?: string) {
  return source ? sourceLabels[source] ?? source : ''
}
