import { resolve } from 'node:path'
import tailwindcss from '@tailwindcss/vite'
import vueJsx from '@vitejs/plugin-vue-jsx'
import { defineConfig } from 'vite'
import svgLoader from 'vite-svg-loader'
import { inlineConstEnums } from '../plugins/constEnums'
import { playerCoreMetadataPlugin } from '../plugins/playerCoreMetadata'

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
    playerCoreMetadataPlugin(),
    inlineConstEnums(),
    vueJsx(),
    tailwindcss(),
    svgLoader(),
  ],
})
