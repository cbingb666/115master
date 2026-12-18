import type { BuildOptions, Plugin } from 'vite'
import { Buffer } from 'node:buffer'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import { githubCdnUrl, withSriHash } from '@115master/shared/cdn'
import { build, normalizePath } from 'vite'

const fileName = '115master.vendor.js'
const globalName = 'MasterVendor'

export async function buildCdnVendor(version: string, target: BuildOptions['target']) {
  const require = createRequire(import.meta.url)
  const mp4Package = dirname(require.resolve('xgplayer-mp4/package.json'))
  const bufferService = normalizePath(resolve(mp4Package, 'es/mp4/buffer-service.js'))
  const workerModule = '\0' + '115master:mp4-worker-disabled'
  const result = await build({
    configFile: false,
    envDir: false,
    logLevel: 'warn',
    publicDir: false,
    build: {
      write: false,
      target,
      lib: {
        entry: resolve(import.meta.dirname, 'cdn-vendor-entry.ts'),
        formats: ['iife'],
        name: globalName,
        fileName: () => fileName,
      },
    },
    plugins: [{
      // 播放驱动关闭 MP4 Worker。若启用，上游会在构造失败后回退到主线程。
      name: '115master:mp4-worker-disabled',
      enforce: 'pre',
      resolveId(source, importer) {
        if (source === '../worker/index.js' && importer === bufferService)
          return workerModule
      },
      load(id) {
        if (id === workerModule) {
          return `
            export class WorkerTaskCancelledError extends Error {}
            export default class {
              constructor() { throw new Error('MP4 Worker is disabled') }
            }
          `
        }
      },
    }],
  })
  const [bundle] = Array.isArray(result) ? result : [result]
  if (!bundle || !('output' in bundle) || bundle.output.length !== 1 || bundle.output[0]?.type !== 'chunk')
    throw new Error('预计 CDN 依赖只生成一个 JavaScript 文件')

  const source = Buffer.from(bundle.output[0].code)
  const sha256 = createHash('sha256').update(source).digest('base64')
  const plugin: Plugin = {
    name: '115master:cdn-vendor',
    generateBundle() {
      this.emitFile({ type: 'asset', fileName, source })
    },
  }
  return {
    plugin,
    url: withSriHash(githubCdnUrl({
      owner: 'cbingb666',
      repo: '115master',
      ref: `cdn-v${version}`,
      path: fileName,
    }), sha256),
    externalGlobals: {
      'assjs': `${globalName}.ass`,
      'xgplayer-mp4': `${globalName}.mp4`,
      'zod': `${globalName}.zod`,
    },
  }
}
