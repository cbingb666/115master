export function normalizeTagIds(ids: readonly string[]) {
  return [...new Set(ids.map(id => id.trim()).filter(Boolean))].sort()
}

export function decodeTagIds(value: string) {
  return normalizeTagIds(value.split(','))
}

export function encodeTagIds(ids: readonly string[]) {
  return normalizeTagIds(ids).join(',')
}
