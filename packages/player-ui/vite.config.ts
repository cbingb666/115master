import { resolve } from 'node:path'
import tailwindcss from '@tailwindcss/vite'
import vueJsx from '@vitejs/plugin-vue-jsx'
import { defineConfig } from 'vite'
import svgLoader from 'vite-svg-loader'

export default defineConfig({
  plugins: [
    vueJsx(),
    tailwindcss(),
    svgLoader(),
    {
      name: 'player-styles-entry',
      generateBundle() {
        this.emitFile({
          type: 'asset',
          fileName: 'styles.css',
          source: '@import "./player.css";\n@source "./";\n',
        })
      },
    },
  ],
  build: {
    target: 'es2020',
    lib: {
      entry: resolve(import.meta.dirname, 'src/index.ts'),
      formats: ['es'],
      fileName: 'index',
      cssFileName: 'player',
    },
    rollupOptions: {
      external: [/^@115master\//, /^@vueuse\//, '@iconify/vue', '@tanstack/vue-virtual', 'assjs', 'lodash', 'vue'],
    },
  },
})
