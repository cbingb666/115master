import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import { searchForWorkspaceRoot } from 'vite'

const require = createRequire(import.meta.url)
const playerDirectory = dirname(require.resolve('libmedia/avplayer'))
const decoderDirectory = resolve(playerDirectory, '../decode')

/** 本地内核的配套解码器；由 Vite 内嵌到用户脚本。 */
export function getLibmediaAliases() {
  return { 'libmedia/decode': decoderDirectory }
}

/** 保留工作区访问权限，同时允许读取本地链接的内核产物。 */
export function getLibmediaFsAllow() {
  return [
    searchForWorkspaceRoot(resolve(import.meta.dirname, '..')),
    playerDirectory,
    decoderDirectory,
  ]
}
