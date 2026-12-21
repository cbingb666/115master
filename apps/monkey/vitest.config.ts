import type { Plugin } from 'vite'
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import { playerCoreMetadataPlugin } from '@115master/player-drivers/vite'
import vueJsx from '@vitejs/plugin-vue-jsx'
import svgLoader from 'vite-svg-loader'
import { defineConfig } from 'vitest/config'
import { sharedVitestTestConfig } from '../../vitest.shared.ts'

const require = createRequire(import.meta.url)
const driverRequire = createRequire(require.resolve('@115master/player-drivers'))
const mp4Entry = resolve(dirname(driverRequire.resolve('xgplayer-mp4/package.json')), 'es/index.js')
const mp4LoaderEntry = resolve(dirname(createRequire(mp4Entry).resolve('xgplayer-mp4-loader/package.json')), 'es/index.js')

const CSS_ID_RE = /\.css(?:\?.*)?$/
const CSS_MODULE_RE = /\.module\.css(?:\?.*)?$/
const VIRTUAL_CSS_PREFIX = '\0vitest-stub-css:'
const VIRTUAL_CSS_MODULE_PREFIX = '\0vitest-stub-css-module:'

/**
 * 单元测试运行在 Node / jsdom 中，不需要触发 Tailwind v4 / daisyUI / Vite CSS 管线编译。
 * 通过 `.js` 虚拟模块 ID 彻底绕过 vite:css，同时保留独立模块标识避免 vi.mock 串扰；
 * 需要验证真实样式编译的测试（如 plugins/__tests__/build.test.ts）自行创建带 tailwindcss() 的 Vite 实例。
 */
function stubTestCssPlugin(): Plugin {
  return {
    name: '115master:vitest-stub-css',
    enforce: 'pre',
    resolveId(source) {
      if (!CSS_ID_RE.test(source))
        return
      const prefix = CSS_MODULE_RE.test(source) ? VIRTUAL_CSS_MODULE_PREFIX : VIRTUAL_CSS_PREFIX
      return `${prefix}${encodeURIComponent(source)}.js`
    },
    load(id) {
      if (id.startsWith(VIRTUAL_CSS_MODULE_PREFIX)) {
        return 'export default new Proxy({}, { get: (_, prop) => typeof prop === "string" ? prop : undefined })'
      }
      if (id.startsWith(VIRTUAL_CSS_PREFIX)) {
        return 'export default ""'
      }
    },
  }
}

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
    vueJsx(),
    stubTestCssPlugin(),
    svgLoader({ svgo: false }),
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
      '../../packages/player-drivers/vitest.config.ts',
      '../../packages/player-features/vitest.config.ts',
      '../../packages/player-session/vitest.config.ts',
      '../../packages/player-ui/vitest.config.ts',
    ],
  },
})
