import type { UserConfig } from 'vite'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { playerCoreMetadataPlugin } from '@115master/player-drivers/vite'
import vueJsx from '@vitejs/plugin-vue-jsx'
import { visualizer } from 'rollup-plugin-visualizer'
import { defineConfig } from 'vite'
import monkey, { cdn, util } from 'vite-plugin-monkey'
import svgLoader from 'vite-svg-loader'
import PKG from './package.json' with { type: 'json' }
import { devSpaceInviteInstaller } from './plugins/dev-space-invite.ts'
import { devConfig } from './plugins/dev.ts'
import { tailwindcss } from './plugins/tailwind.ts'

// eslint-disable-next-line node/prefer-global/process
const env = process.env

const logoSvg = `data:image/svg+xml;base64,${readFileSync(resolve(import.meta.dirname, 'src/assets/logo.svg')).toString('base64')}`
const isProd = env.NODE_ENV === 'production'
const isAnalyze = env.ANALYZE === 'true'
const _cdn = cdn.jsdelivrFastly

/** 115 浏览器 35 和 36 均基于 Chromium 125。 */
const chromeTarget = 'chrome125'

const dev = !isProd ? devConfig(env.BRANCH_PORT) : undefined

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

const app = appConfig()

export default defineConfig({
  ...app,
  optimizeDeps: {
    exclude: ['@libmedia/avplayer'],
  },
  server: dev?.server,
  plugins: [
    playerCoreMetadataPlugin(),
    ...app.plugins,
    isAnalyze && visualizer({
      filename: 'dist/stats.html',
      open: isAnalyze,
      gzipSize: true,
      brotliSize: true,
    }),
    dev && devSpaceInviteInstaller(appConfig),
    monkey({
      entry: 'src/main.ts',
      userscript: {
        'name': dev?.userscript.name ?? '115Master',
        'icon': logoSvg,
        'namespace': '115Master',
        'homepage': PKG.homepage,
        'author': PKG.author,
        'description': PKG.description,
        'supportURL': PKG.bugs?.url,
        'run-at': 'document-start',
        'include': [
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
          'http://115.com/storage',
          'http://115.com/storage?*',
          'http://115.com/storage#*',
          'http://115.com/storage/*',
          'https://115.com/web/lixian/master*',
          'https://dl.115cdn.net/video/token',
        ],
        'exclude': [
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
          'jdforrepam.com',
          'jdbstatic.com',
          'api-shoulei-ssl.xunlei.com',
          'subtitle.v.geilijiasu.com',
          'fastly.jsdelivr.net',
          'raw.githubusercontent.com',
        ],
        'resource': {
          icon: logoSvg,
        },
        'downloadURL':
          'https://github.com/cbingb666/115master/releases/latest/download/115master.user.js',
        'updateURL':
          'https://github.com/cbingb666/115master/releases/latest/download/115master.meta.js',
      },
      build: {
        fileName: '115master.user.js',
        metaFileName: '115master.meta.js',
        externalGlobals: {
          'vue': _cdn('Vue', 'dist/vue.global.prod.js'),
          'localforage': _cdn('localforage', 'dist/localforage.min.js'),
          'lodash': _cdn('_', 'lodash.min.js'),
          'big-integer': _cdn('bigInt', 'BigInteger.min.js').concat(
            util.dataUrl(';window.bigInt=bigInt;'),
          ),
          'blueimp-md5': _cdn('md5', 'js/md5.min.js'),
          'dayjs': _cdn('dayjs', 'dayjs.min.js').concat(
            util.dataUrl(';window.dayjs=dayjs;'),
          ),
          'hls.js': _cdn('Hls', 'dist/hls.min.js'),
          'm3u8-parser': _cdn('m3u8Parser', 'dist/m3u8-parser.min.js'),
        },
      },
    }),
  ],
})
