import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { resolve, sep } from 'node:path'
import tailwindcss from '@tailwindcss/vite'
import vueJsx from '@vitejs/plugin-vue-jsx'
import { defaultClientConditions, defineConfig } from 'vite'
import svgLoader from 'vite-svg-loader'
import { inlineConstEnums } from './plugins/constEnums.ts'
import { playerCoreMetadataPlugin } from './plugins/playerCoreMetadata.ts'

const mock = resolve(import.meta.dirname, 'dev/mock')
const libmedia = resolve(import.meta.dirname, 'node_modules/@cbingb666/libmedia')
const avPlayerEntry = resolve(libmedia, 'avplayer.js')
const wasm = resolve(libmedia, 'wasm')
const libmediaBaseUrl = '/mock-libmedia'

export default defineConfig({
  root: mock,
  publicDir: resolve(mock, 'public'),
  cacheDir: resolve(import.meta.dirname, 'node_modules/.vite-mock'),
  define: { 'import.meta.env.VITE_LIBMEDIA_BASE_URL': JSON.stringify(libmediaBaseUrl) },
  resolve: {
    conditions: ['onnxruntime-web-use-extern-wasm', ...defaultClientConditions],
    alias: [
      { find: '@/utils/drive115Instance', replacement: resolve(mock, 'drive115Instance.ts') },
      { find: '@/utils/actressFaceDB', replacement: resolve(mock, 'actressFaceDB.ts') },
      { find: /^@\/utils\/jav$/, replacement: resolve(mock, 'jav.ts') },
      { find: /^@\/utils\/jav\/javDB$/, replacement: resolve(mock, 'jav.ts') },
      { find: '@/uploads/transport', replacement: resolve(mock, 'upload-runtime.ts') },
      { find: /^@115master\/subtitle-source$/, replacement: resolve(mock, 'subtitle-source.ts') },
      { find: /^\$$/, replacement: resolve(mock, 'userscript.ts') },
      { find: /^vite-plugin-monkey\/dist\/client$/, replacement: resolve(mock, 'userscript.ts') },
      { find: '@', replacement: resolve(import.meta.dirname, 'src') },
    ],
  },
  optimizeDeps: { exclude: ['@libmedia/avplayer'] },
  server: {
    host: '0.0.0.0',
    port: 5261,
    strictPort: true,
    fs: { allow: [resolve(import.meta.dirname, '../..')] },
    headers: {
      'Content-Security-Policy': [
        'default-src \'self\' blob: data:',
        'script-src \'self\' \'unsafe-inline\' \'unsafe-eval\' blob: https://cdn.jsdelivr.net/npm/@mediapipe/ https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/',
        'style-src \'self\' \'unsafe-inline\'',
        'connect-src \'self\' ws: wss: blob: data: https://cdn.jsdelivr.net/npm/@mediapipe/ https://storage.googleapis.com/mediapipe-models/ https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/',
        'img-src \'self\' blob: data:',
        'media-src \'self\' blob:',
        'worker-src \'self\' blob:',
        'frame-src \'none\'',
        'object-src \'none\'',
      ].join('; '),
    },
  },
  plugins: [
    {
      name: 'mock-local-libmedia',
      configureServer(server) {
        server.middlewares.use(libmediaBaseUrl, async (request, response, next) => {
          const path = resolve(libmedia, `.${decodeURIComponent((request.url ?? '/').split('?')[0])}`)
          const isPlayer = path === avPlayerEntry
          const isWasm = path.startsWith(`${wasm}${sep}`) && path.endsWith('.wasm')
          if (!isPlayer && !isWasm) {
            response.statusCode = 404
            response.end()
            return
          }
          try {
            const info = await stat(path)
            response.setHeader('Content-Type', isPlayer ? 'text/javascript' : 'application/wasm')
            response.setHeader('Content-Length', info.size)
            createReadStream(path).pipe(response)
          }
          catch { next() }
        })
      },
    },
    playerCoreMetadataPlugin(),
    inlineConstEnums(),
    vueJsx(),
    tailwindcss(),
    svgLoader(),
  ],
})
