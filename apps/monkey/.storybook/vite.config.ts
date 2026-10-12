import { resolve } from 'node:path'
import * as transformer from '@libmedia/cheap/build/transformer'
import typescript from '@rollup/plugin-typescript'
import tailwindcss from '@tailwindcss/vite'
import vue from '@vitejs/plugin-vue'
import vueJsx from '@vitejs/plugin-vue-jsx'
import { defineConfig } from 'vite'
import svgLoader from 'vite-svg-loader'

export default defineConfig({
  resolve: {
    alias: [
      { find: '@', replacement: resolve(__dirname, '../src') },
      { find: /^\$$/, replacement: resolve(__dirname, './userscript.ts') },
      { find: /^vite-plugin-monkey\/dist\/client$/, replacement: resolve(__dirname, './userscript.ts') },
    ],
  },
  optimizeDeps: {
    exclude: ['@libmedia/avplayer'],
  },
  plugins: [
    typescript({
      tsconfig: './tsconfig.app.json',
      transformers: {
        before: [{ type: 'program', factory: program => transformer.before(program) }],
      },
    }),
    vue(),
    vueJsx(),
    tailwindcss(),
    svgLoader(),
  ],
})
