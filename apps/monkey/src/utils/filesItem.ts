import type { Share } from '@115master/drive115'

/** 只有带提取码的压缩文件可以进入云解压流程。 */
export function isExtractable(item: Share.Entity.FilesItem) {
  return item.fc === 1 && !!item.pc
    && ['zip', 'rar', '7z', 'tar', 'gz', 'part'].includes((item.ico || item.n.split('.').pop() || '').toLowerCase())
}

/** 获取文件/目录项的统一标识（文件夹为 cid，文件为 fid） */
export function getFilesItemId(item: Share.Entity.FilesItem): string {
  return item.fc === 0 ? item.cid : item.fid
}
