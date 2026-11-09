import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import { searchForWorkspaceRoot } from 'vite'

const require = createRequire(import.meta.url)

/** 保留工作区访问权限，同时允许读取本地链接的内核产物。 */
export function getLibmediaFsAllow() {
  return [
    searchForWorkspaceRoot(resolve(import.meta.dirname, '..')),
    dirname(require.resolve('libmedia/avplayer')),
  ]
}
