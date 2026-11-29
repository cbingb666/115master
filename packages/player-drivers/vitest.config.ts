import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import { defineConfig } from 'vitest/config'
import { sharedVitestTestConfig } from '../../vitest.shared.ts'

const require = createRequire(import.meta.url)
const mp4Entry = resolve(dirname(require.resolve('xgplayer-mp4/package.json')), 'es/index.js')
const mp4LoaderEntry = resolve(dirname(createRequire(mp4Entry).resolve('xgplayer-mp4-loader/package.json')), 'es/index.js')

export default defineConfig({
  resolve: {
    alias: [
      // AVPlayer 使用第三方 const enum，测试也走 TypeScript 编译后的内核。
      { find: '../src/useAvPlayerCore.js', replacement: resolve(import.meta.dirname, 'dist/useAvPlayerCore.js') },
      { find: '../src/libmedia.js', replacement: resolve(import.meta.dirname, 'dist/libmedia.js') },
      { find: /^xgplayer-mp4$/, replacement: mp4Entry },
      { find: /^xgplayer-mp4-loader$/, replacement: mp4LoaderEntry },
    ],
  },
  test: {
    ...sharedVitestTestConfig,
    server: { deps: { inline: [/xgplayer-mp4/] } },
    coverage: {
      provider: 'v8',
      reporter: ['text', 'html'],
    },
  },
})
