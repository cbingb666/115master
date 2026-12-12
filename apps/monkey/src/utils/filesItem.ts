import type { Share } from '@115master/drive115'

/** 网盘字幕支持整理台词或直接阅读原文。 */
export function getSubtitleFileFormat(item: Share.Entity.FilesItem): string | undefined {
  if (item.fc !== 1)
    return
  const formats = ['srt', 'vtt', 'ass', 'ssa']
  return [item.ico, item.n.split('.').pop()]
    .map(value => value?.toLowerCase())
    .find((value): value is string => !!value && formats.includes(value))
}

export function isNfoFile(item: Share.Entity.FilesItem): item is Share.Entity.FileItem {
  return item.fc === 1 && /\.nfo$/i.test(item.n)
}

/** 只有带提取码的压缩文件可以进入云解压流程。 */
export function isExtractable(item: Share.Entity.FilesItem) {
  return item.fc === 1 && !!item.pc
    && ['zip', 'rar', '7z', 'tar', 'gz', 'part'].includes((item.ico || item.n.split('.').pop() || '').toLowerCase())
}

/** 获取文件/目录项的统一标识（文件夹为 cid，文件为 fid） */
export function getFilesItemId(item: Share.Entity.FilesItem): string {
  return item.fc === 0 ? item.cid : item.fid
}

/** Web 文件的 cid 指向所在目录；文件夹的 cid 是自身 ID，应使用 pid。 */
export function getFilesItemParent(item: Share.Entity.FilesItem): string {
  return (item.fc === 1 ? [item.cid, item.pid] : [item.pid])
    .find(value => typeof value === 'string' && /^\d+$/.test(value)) ?? ''
}
