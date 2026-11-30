import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import tailwindcss from '@tailwindcss/vite'
import vueJsx from '@vitejs/plugin-vue-jsx'
import { defineConfig } from 'vite'
import svgLoader from 'vite-svg-loader'

const sourceDir = resolve(import.meta.dirname, 'src')
const consumerStyles = ['player-theme.css', 'components/Controls/PlayerControlSurface.css']

export default defineConfig({
  plugins: [
    vueJsx(),
    tailwindcss(),
    svgLoader(),
    {
      name: 'player-styles-entry',
      buildStart() {
        for (const file of consumerStyles)
          this.addWatchFile(resolve(sourceDir, file))
      },
      generateBundle() {
        for (const file of consumerStyles) {
          this.emitFile({
            type: 'asset',
            fileName: file,
            source: readFileSync(resolve(sourceDir, file)),
          })
        }
        this.emitFile({
          type: 'asset',
          fileName: 'styles.css',
          source: [
            '@import "./player.css";',
            ...consumerStyles.map(file => `@import "./${file}";`),
            '@source "./";',
            '',
          ].join('\n'),
        })
      },
    },
  ],
  build: {
    target: 'es2020',
    lib: {
      entry: resolve(sourceDir, 'index.ts'),
      formats: ['es'],
      fileName: 'index',
      cssFileName: 'player',
    },
    rollupOptions: {
      external: [/^@115master\//, /^@vueuse\//, '@iconify/vue', '@tanstack/vue-virtual', 'assjs', 'lodash', 'vue'],
    },
  },
})
