import { createReadStream, existsSync } from 'node:fs'
import { stat } from 'node:fs/promises'
import { dirname, resolve, sep } from 'node:path'
import { playerCoreMetadataPlugin, resolveLibmediaEntry } from '@115master/player-drivers/vite'
import { CDN_BASE_URL, EXTERNAL_CDN_ASSETS } from '@115master/shared/cdn'
import vueJsx from '@vitejs/plugin-vue-jsx'
import { defineConfig } from 'vite'
import svgLoader from 'vite-svg-loader'
import { tailwindcss } from './plugins/tailwind.ts'

const mock = resolve(import.meta.dirname, 'dev/mock')
const avPlayerEntry = resolveLibmediaEntry()
const libmedia = dirname(avPlayerEntry)
const wasm = resolve(libmedia, 'wasm')
const libmediaBaseUrl = '/mock-libmedia'

export default defineConfig({
  root: mock,
  publicDir: resolve(mock, 'public'),
  cacheDir: resolve(import.meta.dirname, 'node_modules/.vite-mock'),
  define: {
    'import.meta.env.VITE_LIBMEDIA_BASE_URL': JSON.stringify(libmediaBaseUrl),
    'import.meta.env.VITE_LOCAL_FACE_MODEL': JSON.stringify(existsSync(resolve(mock, 'public/face_detection_yunet_2023mar.onnx.local')) ? '/face_detection_yunet_2023mar.onnx.local' : ''),
    'import.meta.env.VITE_LOCAL_PERSON_MODEL': JSON.stringify(existsSync(resolve(mock, 'public/FastestDet.bin.local')) ? '/FastestDet.bin.local' : ''),
  },
  resolve: {
    alias: [
      { find: '@/utils/drive115Instance', replacement: resolve(mock, 'drive115Instance.ts') },
      { find: '@/adapters/movieSource/actress', replacement: resolve(mock, 'actressFaceDB.ts') },
      { find: '@/adapters/movieSource/clients', replacement: resolve(mock, 'jav.ts') },
      { find: '@/adapters/movieSource/scraper', replacement: resolve(mock, 'mediaLibraryScraper.ts') },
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
        `script-src 'self' 'unsafe-inline' 'unsafe-eval' blob: ${CDN_BASE_URL}`,
        'style-src \'self\' \'unsafe-inline\'',
        `connect-src 'self' ws: wss: blob: data: ${CDN_BASE_URL} ${EXTERNAL_CDN_ASSETS.mediaPipeSkinModel}`,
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
          let path: string
          try {
            path = resolve(libmedia, `.${decodeURIComponent((request.url ?? '/').split('?')[0])}`)
          }
          catch {
            response.statusCode = 400
            response.end()
            return
          }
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
    vueJsx(),
    tailwindcss(),
    svgLoader(),
  ],
})
