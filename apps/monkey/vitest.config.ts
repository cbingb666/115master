import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import tailwindcss from '@tailwindcss/vite'
import vueJsx from '@vitejs/plugin-vue-jsx'
import svgLoader from 'vite-svg-loader'
import { defineConfig } from 'vitest/config'
import { sharedVitestTestConfig } from '../../vitest.shared.ts'
import { inlineConstEnums } from './plugins/constEnums.ts'
import { playerCoreMetadataPlugin } from './plugins/playerCoreMetadata.ts'

const require = createRequire(import.meta.url)
const mp4Entry = resolve(dirname(require.resolve('xgplayer-mp4/package.json')), 'es/index.js')
const mp4LoaderEntry = resolve(dirname(createRequire(mp4Entry).resolve('xgplayer-mp4-loader/package.json')), 'es/index.js')

export default defineConfig({
  resolve: {
    alias: [
      { find: '@', replacement: resolve(import.meta.dirname, 'src') },
      { find: /^\$$/, replacement: resolve(import.meta.dirname, 'testing/userscript.ts') },
      { find: /^vite-plugin-monkey\/dist\/client$/, replacement: resolve(import.meta.dirname, 'testing/userscript.ts') },
    ],
  },
  optimizeDeps: {
    exclude: ['@libmedia/avplayer'],
  },
  plugins: [
    playerCoreMetadataPlugin(),
    inlineConstEnums(),
    vueJsx(),
    tailwindcss(),
    svgLoader(),
  ],
  test: {
    ...sharedVitestTestConfig,
    projects: [
      {
        extends: true,
        resolve: {
          alias: [
            { find: /^xgplayer-mp4$/, replacement: mp4Entry },
            { find: /^xgplayer-mp4-loader$/, replacement: mp4LoaderEntry },
          ],
        },
        test: {
          name: 'unit',
          environment: 'node',
          setupFiles: ['./testing/setup.ts'],
          /** 使用用户脚本实际打包的 ESM 补丁入口验证。 */
          server: { deps: { inline: [/xgplayer-mp4/] } },
          include: ['**/__tests__/**/*.test.ts'],
          coverage: {
            provider: 'v8',
            reporter: ['text', 'html'],
          },
        },
      },
    ],
  },
})
