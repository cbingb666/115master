import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { storybookTest } from '@storybook/addon-vitest/vitest-plugin'
import { playwright } from '@vitest/browser-playwright'
import { defineConfig, mergeConfig } from 'vitest/config'
import vite from './.storybook/vite.config'

const require = createRequire(import.meta.url)
const mp4Entry = resolve(dirname(require.resolve('xgplayer-mp4/package.json')), 'es/index.js')
const transmuxerEntry = resolve(dirname(require.resolve('xgplayer-transmuxer/package.json')), 'es/index.js')
const mp4LoaderEntry = resolve(dirname(createRequire(mp4Entry).resolve('xgplayer-mp4-loader/package.json')), 'es/index.js')

export default mergeConfig(vite, defineConfig({
  optimizeDeps: {
    include: [
      '@storybook/addon-a11y',
      '@storybook/addon-vitest',
      '@storybook/vue3-vite',
    ],
  },
  test: {
    projects: [
      {
        extends: true,
        resolve: {
          alias: [
            { find: /^xgplayer-transmuxer$/, replacement: transmuxerEntry },
            { find: /^xgplayer-mp4$/, replacement: mp4Entry },
            { find: /^xgplayer-mp4-loader$/, replacement: mp4LoaderEntry },
          ],
        },
        test: {
          name: 'unit',
          environment: 'node',
          /** 使用用户脚本实际打包的 ESM 补丁入口验证。 */
          server: { deps: { inline: [/xgplayer-mp4/, /xgplayer-transmuxer/] } },
          include: ['**/__tests__/**/*.test.ts'],
          coverage: {
            provider: 'v8',
            reporter: ['text', 'html'],
          },
        },
      },
      {
        extends: true,
        plugins: [
          storybookTest({
            configDir: resolve(dirname(fileURLToPath(import.meta.url)), '.storybook'),
            initialGlobals: { theme: 'dark' },
          }),
        ],
        test: {
          name: 'storybook-dark',
          browser: {
            enabled: true,
            provider: playwright(),
            headless: true,
            instances: [{ browser: 'chromium' }],
          },
        },
      },
      {
        extends: true,
        plugins: [
          storybookTest({
            configDir: resolve(dirname(fileURLToPath(import.meta.url)), '.storybook'),
            initialGlobals: { theme: 'light' },
          }),
        ],
        test: {
          name: 'storybook-light',
          browser: {
            enabled: true,
            provider: playwright(),
            headless: true,
            instances: [{ browser: 'chromium' }],
          },
        },
      },
    ],
  },
}))
