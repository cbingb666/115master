export { calculateOshash } from './oshash.ts'

/**
 * 获取文件扩展名
 */
export function getFileExtensionByUrl(url: string) {
  const pathname = new URL(url).pathname
  const filename = pathname.slice(pathname.lastIndexOf('/') + 1)
  const dot = filename.lastIndexOf('.')
  return dot > 0 && dot < filename.length - 1 ? filename.slice(dot + 1) : undefined
}
