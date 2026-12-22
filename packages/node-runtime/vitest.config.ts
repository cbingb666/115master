import { defineConfig } from 'vitest/config'
import { sharedVitestTestConfig } from '../../vitest.shared.ts'

export default defineConfig({
  test: {
    ...sharedVitestTestConfig,
    environment: 'node',
    globals: true,
  },
})
