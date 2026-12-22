import type { UserConfig } from 'vite'
import { Buffer } from 'node:buffer'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { playerCoreMetadataPlugin } from '@115master/player-drivers/vite'
import { CDN_HOST, npmCdnUrl, withSriHash } from '@115master/shared/cdn'
import vueJsx from '@vitejs/plugin-vue-jsx'
import { zipSync } from 'fflate'
import { visualizer } from 'rollup-plugin-visualizer'
import { defineConfig, loadEnv } from 'vite'
import monkey, { util } from 'vite-plugin-monkey'
import svgLoader from 'vite-svg-loader'
import PKG from './package.json' with { type: 'json' }
import { resolveBuildVariant } from './plugins/build-variant.ts'
import { buildCdnVendor } from './plugins/cdn-vendor.ts'
import { devGmClient } from './plugins/dev-gm.ts'
import { devSpaceInviteInstaller } from './plugins/dev-space-invite.ts'
import { devConfig } from './plugins/dev.ts'
import { tailwindcss } from './plugins/tailwind.ts'

// eslint-disable-next-line node/prefer-global/process
const env = process.env

const logoSvgSource = readFileSync(resolve(import.meta.dirname, 'src/assets/logo.svg'), 'utf8')
const logoSvg = `data:image/svg+xml;base64,${Buffer.from(logoSvgSource, 'utf8').toString('base64')}`
const isProd = env.NODE_ENV === 'production'
const isAnalyze = env.ANALYZE === 'true'
/** 校验值来自锁文件对应的本地发布包，构建时不访问 CDN。 */
function pinnedCdn(globalName: string, file: string): Array<string | ((version: string, pkg: string) => string)> {
  return [globalName, (version: string, pkg: string) => {
    const source = readFileSync(resolve(import.meta.dirname, 'node_modules', pkg, file))
    const digest = createHash('sha256').update(source).digest('base64')
    return withSriHash(npmCdnUrl({ pkg, version, path: file }), digest)
  }]
}

/** 115 浏览器 35 和 36 均基于 Chromium 125。 */
const chromeTarget = 'chrome125'

const dev = !isProd ? devConfig(env.BRANCH_PORT) : undefined
const namespace = '115Master'

function appConfig() {
  return {
    resolve: {
      alias: {
        '@': resolve(import.meta.dirname, 'src'),
      },
    },
    build: {
      target: ['es2020', 'edge88', 'firefox78', chromeTarget, 'safari14'],
      cssTarget: chromeTarget, // 保留音量条和弹窗圆角依赖的 CSS 逻辑属性。
      minify: true,
    },
    plugins: [vueJsx(), tailwindcss(), svgLoader()],
  } satisfies UserConfig
}

/** PR 的评论工作流取自默认分支，可能只托管主脚本。导入包仅含同次构建的助手。 */
function helperArchive() {
  const file = '115master-magnet.user.js'
  const script = readFileSync(resolve(import.meta.dirname, 'dist', file))
  const zip = zipSync({ [file]: script }, { mtime: new Date(2000, 0, 1) })
  return `data:application/zip;base64,${Buffer.from(zip).toString('base64')}`
}

const app = appConfig()

export default defineConfig(async ({ command, mode }): Promise<UserConfig> => {
  const vendor = command === 'build' && mode === 'cdn'
    ? await buildCdnVendor(PKG.version, app.build.target)
    : undefined
  const buildVariant = command === 'build' && mode !== 'cdn'
    ? resolveBuildVariant(env, {
        pkgVersion: PKG.version,
        description: PKG.description,
        homepage: PKG.homepage,
        logoSvgSource,
      })
    : undefined
  const iconSvg = buildVariant?.iconDataUrl ?? logoSvg
  return {
    ...app,
    // 双脚本构建由助手先清空 dist，主脚本保留助手产物。CDN 构建仍独立清理。
    build: { ...app.build, emptyOutDir: mode === 'cdn' },
    define: {
      'import.meta.env.MAGNET_INSTALL_URL': JSON.stringify(buildVariant?.kind === 'pr'
        ? helperArchive()
        : command === 'build'
          ? buildVariant?.downloadURL.replace(/115master\.user\.js$/, '115master-magnet.user.js') ?? `${PKG.homepage}/releases/latest/download/115master-magnet.user.js`
          : ''),
    },
    optimizeDeps: {
      exclude: ['@libmedia/avplayer'],
    },
    server: dev?.server,
    plugins: [
      playerCoreMetadataPlugin(),
      ...app.plugins,
      vendor?.plugin,
      isAnalyze && visualizer({
        filename: 'dist/stats.html',
        open: isAnalyze,
        gzipSize: true,
        brotliSize: true,
      }),
      dev && !env.VITEST && {
        name: '115master:dev-source-keys',
        apply: 'serve',
        configResolved({ mode, server, env: client }) {
          const local = loadEnv(mode, resolve(import.meta.dirname, '../..'), ['STASHDB_', 'THEPORNDB_'])
          if (env.STASHDB_ENDPOINT !== undefined && env.STASHDB_API_KEY === undefined)
            delete local.STASHDB_API_KEY
          if (!local.STASHDB_API_KEY && !local.THEPORNDB_API_KEY)
            return
          server.host = '127.0.0.1'
          server.cors = { origin: ['https://115.com', 'https://dl.115cdn.net'] }
          client.STASHDB_ENDPOINT = local.STASHDB_ENDPOINT?.trim()
          client.STASHDB_API_KEY = local.STASHDB_API_KEY?.trim()
          client.THEPORNDB_API_KEY = local.THEPORNDB_API_KEY?.trim()
        },
      },
      dev && devSpaceInviteInstaller(appConfig),
      dev && devGmClient(dev.userscript.name, namespace),
      monkey({
        entry: 'src/main.ts',
        userscript: {
          'name': dev?.userscript.name ?? '115Master',
          ...(buildVariant && { version: buildVariant.version }),
          'icon': iconSvg,
          'namespace': namespace,
          'homepage': PKG.homepage,
          'author': PKG.author,
          'description': buildVariant?.description ?? PKG.description,
          ...(vendor && { require: [vendor.url] }),
          'supportURL': PKG.bugs?.url,
          'run-at': 'document-start',
          'include': [
            'https://115.com/',
            'https://115.com/?ct*',
            'https://115.com/?aid*',
            'https://115.com/?mode=wangpan*',
            'https://115.com/?*&mode=wangpan*',
            'https://115.com/?mode=search*',
            'https://115.com/?*&mode=search*',
            'https://115.com/storage',
            'https://115.com/storage?*',
            'https://115.com/storage#*',
            'https://115.com/storage/*',
            'https://115.com/web/lixian/master*',
            'https://dl.115cdn.net/video/token',
            'https://dl.115cdn.net/web/lixian/master/magnet/*',
          ],
          'exclude': [
            'https://115.com/web/lixian/master/?magnet-probe=*',
            'https://*.115.com/bridge*',
            'https://*.115.com/static*',
            'https://q.115.com/*',
          ],
          // 自动允许脚本跨域访问的域名
          'connect': [
            // LAN bridge accepts only canonical RFC1918 targets at runtime; users' IPs vary.
            '*',
            '127.0.0.1',
            '115.com',
            '115vod.com',
            'aps.115.com',
            'webapi.115.com',
            'proapi.115.com',
            'passportapi.115.com',
            'qrcodeapi.115.com',
            'captchaapi.115.com',
            'aq.115.com',
            'uplb.115.com',
            'cpats01.115.com',
            'dl.115cdn.net',
            'cdnfhnfile.115cdn.net',
            'fhnfile.oss-cn-shenzhen.aliyuncs.com',
            '*.oss-cn-shenzhen.aliyuncs.com',
            'v.anxia.com',
            'subtitlecat.com',
            'javbus.com',
            'javdb.com',
            'stashdb.org',
            'theporndb.net',
            'api.themoviedb.org',
            'image.tmdb.org',
            'jdforrepam.com',
            'jdbstatic.com',
            'api-shoulei-ssl.xunlei.com',
            'subtitle.v.geilijiasu.com',
            CDN_HOST,
            'api.github.com',
            // eslint-disable-next-line no-restricted-syntax -- actressFaceDB 索引源站兜底域名
            'raw.githubusercontent.com',
          ],
          'resource': {
            icon: iconSvg,
          },
          'downloadURL':
            buildVariant?.downloadURL ?? 'https://github.com/cbingb666/115master/releases/latest/download/115master.user.js',
          'updateURL':
            buildVariant?.updateURL ?? 'https://github.com/cbingb666/115master/releases/latest/download/115master.meta.js',
        },
        build: {
          fileName: '115master.user.js',
          metaFileName: '115master.meta.js',
          systemjs: 'inline',
          externalGlobals: {
            'vue': pinnedCdn('Vue', 'dist/vue.global.prod.js'),
            'localforage': pinnedCdn('localforage', 'dist/localforage.min.js'),
            'lodash': pinnedCdn('_', 'lodash.min.js'),
            'blueimp-md5': pinnedCdn('md5', 'js/md5.min.js'),
            'dayjs': pinnedCdn('dayjs', 'dayjs.min.js').concat(
              util.dataUrl(';window.dayjs=dayjs;'),
            ),
            'hls.js': pinnedCdn('Hls', 'dist/hls.min.js'),
            'm3u8-parser': pinnedCdn('m3u8Parser', 'dist/m3u8-parser.min.js'),
            ...vendor?.externalGlobals,
          },
        },
      }),
    ],
  }
})
