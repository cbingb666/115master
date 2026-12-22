import { defineConfig } from 'vitest/config'
import { sharedVitestTestConfig } from '../../vitest.shared.ts'

export default defineConfig({
  test: {
    ...sharedVitestTestConfig,
    environment: 'jsdom',
    globals: true,
    coverage: {
      provider: 'v8',
      reporter: ['text', 'html'],
    },
  },
})
