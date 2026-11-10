import { fileURLToPath } from 'node:url'
import tailwindcss from '@tailwindcss/vite'
import vueJsx from '@vitejs/plugin-vue-jsx'
import { defineConfig } from 'vite'

export default defineConfig({
  root: fileURLToPath(new URL('./web', import.meta.url)),
  plugins: [vueJsx(), tailwindcss()],
  build: { outDir: '../dist/web', emptyOutDir: true },
})
