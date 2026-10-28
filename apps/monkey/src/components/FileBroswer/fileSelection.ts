import type { Share } from '@115master/drive115'

export function canPickFile(item: Share.Entity.FilesItem, extensions: readonly string[] = []): boolean {
  if (item.fc !== 1)
    return false
  const extension = item.n.match(/\.([^.]+)$/)?.[1] ?? item.ico
  return extensions.length === 0 || extensions.some(value => value.replace(/^\./, '').toLowerCase() === extension.toLowerCase())
}
