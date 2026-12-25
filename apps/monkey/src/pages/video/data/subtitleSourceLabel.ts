const sourceLabels: Record<string, string> = {
  'Built-in': '网盘',
  'Upload': '网盘',
  'Thunder': '迅雷',
}

export function subtitleSourceLabel(source?: string) {
  return source ? sourceLabels[source] ?? source : ''
}
