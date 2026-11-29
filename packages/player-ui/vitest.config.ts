import tailwindcss from '@tailwindcss/vite'
import vueJsx from '@vitejs/plugin-vue-jsx'
import svgLoader from 'vite-svg-loader'
import { defineConfig } from 'vitest/config'
import { sharedVitestTestConfig } from '../../vitest.shared.ts'

export default defineConfig({
  plugins: [vueJsx(), tailwindcss(), svgLoader()],
  test: {
    ...sharedVitestTestConfig,
    include: ['src/**/__tests__/**/*.test.ts'],
    setupFiles: ['./testing/setup.ts'],
  },
})
