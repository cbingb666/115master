import vueJsx from '@vitejs/plugin-vue-jsx'
import { defineConfig } from 'vitest/config'
import { sharedVitestTestConfig } from '../../vitest.shared.ts'

export default defineConfig({
  plugins: [vueJsx()],
  test: {
    ...sharedVitestTestConfig,
    environment: 'jsdom',
    include: ['src/**/__tests__/**/*.test.ts'],
  },
})
