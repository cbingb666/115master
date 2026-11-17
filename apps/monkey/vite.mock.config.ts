import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { resolve, sep } from 'node:path'
import tailwindcss from '@tailwindcss/vite'
import vueJsx from '@vitejs/plugin-vue-jsx'
import { defineConfig } from 'vite'
import svgLoader from 'vite-svg-loader'
import { inlineConstEnums } from './plugins/constEnums'
import { playerCoreMetadataPlugin } from './plugins/playerCoreMetadata'

const mock = resolve(__dirname, 'dev/mock')
const wasm = resolve(__dirname, 'node_modules/@cbingb666/libmedia/wasm')

export default defineConfig({
  root: mock,
  publicDir: resolve(mock, 'public'),
  cacheDir: resolve(__dirname, 'node_modules/.vite-mock'),
  define: { 'import.meta.env.VITE_MEDIA_WASM_BASE_URL': JSON.stringify('/mock-wasm') },
  resolve: {
    alias: [
      { find: '@/utils/drive115Instance', replacement: resolve(mock, 'drive115Instance.ts') },
      { find: '@/utils/actressFaceDB', replacement: resolve(mock, 'actressFaceDB.ts') },
      { find: '@/uploads/transport', replacement: resolve(mock, 'upload-runtime.ts') },
      { find: /^@115master\/subtitle-source$/, replacement: resolve(mock, 'subtitle-source.ts') },
      { find: /^\$$/, replacement: resolve(mock, 'userscript.ts') },
      { find: /^vite-plugin-monkey\/dist\/client$/, replacement: resolve(mock, 'userscript.ts') },
      { find: '@', replacement: resolve(__dirname, 'src') },
    ],
  },
  optimizeDeps: { exclude: ['@libmedia/avplayer'] },
  server: {
    host: '127.0.0.1',
    port: 5261,
    strictPort: true,
    fs: { allow: [resolve(__dirname, '../..')] },
    headers: {
      'Content-Security-Policy': 'default-src \'self\' blob: data:; script-src \'self\' \'unsafe-inline\' \'unsafe-eval\' blob:; style-src \'self\' \'unsafe-inline\'; connect-src \'self\' ws: wss: blob: data:; img-src \'self\' blob: data:; media-src \'self\' blob:; worker-src \'self\' blob:; frame-src \'none\'; object-src \'none\'',
    },
  },
  plugins: [
    {
      name: 'mock-local-wasm',
      configureServer(server) {
        server.middlewares.use('/mock-wasm', async (request, response, next) => {
          const path = resolve(wasm, `.${decodeURIComponent((request.url ?? '/').split('?')[0])}`)
          if (!path.startsWith(`${wasm}${sep}`) || !path.endsWith('.wasm')) {
            response.statusCode = 404
            response.end()
            return
          }
          try {
            const info = await stat(path)
            response.setHeader('Content-Type', 'application/wasm')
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
