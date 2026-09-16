interface Permissions {
  name: string
  queryPermission: (options: { mode: 'read' }) => Promise<PermissionState>
  requestPermission: (options: { mode: 'read' }) => Promise<PermissionState>
}

export interface LocalFile extends Permissions {
  kind: 'file'
  getFile: () => Promise<File>
}

export interface LocalDirectory extends Permissions {
  kind: 'directory'
  values: () => AsyncIterable<LocalFile | LocalDirectory>
  getDirectoryHandle: (name: string) => Promise<LocalDirectory>
  getFileHandle: (name: string) => Promise<LocalFile>
}

/** 保存用户授权的根句柄与相对路径，不复制文件内容。目录内文件共用同一授权。 */
export interface UploadSource {
  id: string
  handle: LocalFile | LocalDirectory
  path: string[]
  modified: number
}
