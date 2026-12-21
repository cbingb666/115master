import { defineConfig } from 'vitest/config'
import { sharedVitestTestConfig } from '../../vitest.shared.ts'

export default defineConfig({
  test: {
    ...sharedVitestTestConfig,
    environment: 'node',
    globals: true,
    include: ['training/**/*.test.ts', 'src/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'html'],
    },
  },
})
