import { defineConfig, mergeConfig } from 'vitest/config'
import { sharedVitestTestConfig } from '../../vitest.shared.ts'
import vite from './vite.config.ts'

export default mergeConfig(vite, defineConfig({
  test: {
    ...sharedVitestTestConfig,
    name: 'unit',
    environment: 'node',
    include: ['src/**/__tests__/**/*.test.ts'],
  },
}))
