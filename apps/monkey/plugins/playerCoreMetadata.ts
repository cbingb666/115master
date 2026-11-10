import type { Plugin } from 'vite'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { normalizePath } from 'vite'

const require = createRequire(import.meta.url)
const moduleId = 'virtual:player-core-metadata'
const resolvedModuleId = `\0${moduleId}`

const hlsRelease = {
  version: '1.6.15',
  // npm 发布元数据的 gitHead：https://registry.npmjs.org/hls.js/1.6.15
  commit: 'ac191061e6bfdec8def1f0e97ebdb5fe657c2dbf',
}
const mp4Release = {
  version: '3.0.27',
  // 上游发布标签：https://github.com/bytedance/xgplayer/tree/v3.0.27
  commit: '2eaac0106d2e9201b33b25ca88b69aac0387f122',
}
const avPlayerRelease = {
  version: '1.3.1',
  // 附注标签解引用后的提交：https://github.com/zhaohappy/libmedia/tree/v1.3.1
  commit: '152f629d3021fd8013efa464fcb7b55f9fbe7753',
}

function resolveReleaseCommit(name: string, version: string, release: { version: string, commit: string }) {
  if (version !== release.version)
    throw new Error(`${name} ${version} 缺少已核验的发布提交，请更新播放内核元数据。`)
  return release.commit
}

function resolveAvPlayerBuild(source: string) {
  /** libmedia 在打包时把 git describe --tags 写入 AVPlayer 日志。 */
  const build = /AVPlayer version v(\d+\.\d+\.\d+)(?:(-\d+)-g([\da-f]{7,40}))? Copyright/.exec(source)
  if (!build)
    throw new Error('AvPlayer 产物缺少可识别的构建版本，请检查 libmedia/avplayer。')

  const [, release, distance = '', embeddedCommit] = build
  const commit = embeddedCommit ?? resolveReleaseCommit('AvPlayer', release, avPlayerRelease)
  return {
    version: `${release}${distance}`,
    commit,
    // 本地产物中的提交未必已发布，只有已核验的发布提交提供链接。
    commitUrl: embeddedCommit ? undefined : `https://github.com/zhaohappy/libmedia/commit/${commit}`,
  }
}

export function resolvePlayerCoreMetadata(hlsVersion: string, mp4Version: string, avPlayerSource: string) {
  const hlsCommit = resolveReleaseCommit('HLS.js', hlsVersion, hlsRelease)
  const mp4Commit = resolveReleaseCommit('xgplayer-mp4', mp4Version, mp4Release)
  const avPlayer = resolveAvPlayerBuild(avPlayerSource)

  return [
    {
      name: 'HLS.js',
      version: hlsVersion,
      commit: hlsCommit,
      commitUrl: `https://github.com/video-dev/hls.js/commit/${hlsCommit}`,
    },
    {
      name: 'xgplayer-mp4',
      version: mp4Version,
      commit: mp4Commit,
      commitUrl: `https://github.com/bytedance/xgplayer/commit/${mp4Commit}`,
      patched: true,
      upstream: true,
    },
    {
      name: 'AvPlayer',
      ...avPlayer,
    },
  ] as const
}

function readVersion(file: string): string {
  const manifest: { version?: unknown } = JSON.parse(readFileSync(file, 'utf8'))
  if (typeof manifest.version !== 'string')
    throw new TypeError(`${file} 缺少版本信息。`)
  return manifest.version
}

export function playerCoreMetadataPlugin(): Plugin {
  let avPlayerEntry: string | undefined

  return {
    name: 'player-core-metadata',
    resolveId(id) {
      if (id === moduleId)
        return resolvedModuleId
    },
    load(id) {
      if (id !== resolvedModuleId)
        return

      const hlsManifest = require.resolve('hls.js/package.json')
      const mp4Manifest = require.resolve('xgplayer-mp4/package.json')
      avPlayerEntry = normalizePath(require.resolve('libmedia/avplayer'))
      for (const file of [hlsManifest, mp4Manifest, avPlayerEntry])
        this.addWatchFile(file)

      const metadata = resolvePlayerCoreMetadata(
        readVersion(hlsManifest),
        readVersion(mp4Manifest),
        readFileSync(avPlayerEntry, 'utf8'),
      )
      return `export const playerCoreMetadata = ${JSON.stringify(metadata)}`
    },
    handleHotUpdate({ file, modules, server }) {
      if (file !== avPlayerEntry)
        return

      const metadata = server.moduleGraph.getModuleById(resolvedModuleId)
      if (metadata && !modules.includes(metadata))
        return [...modules, metadata]
    },
  }
}
