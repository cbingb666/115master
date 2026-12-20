import vueJsx from '@vitejs/plugin-vue-jsx'
import { defineConfig } from 'vitest/config'
import { sharedVitestTestConfig } from '../../vitest.shared.ts'

export default defineConfig({
  test: {
    ...sharedVitestTestConfig,
    projects: [
      {
        extends: true,
        test: {
          name: 'node',
          environment: 'node',
          include: ['src/**/*.test.ts'],
        },
      },
      {
        extends: true,
        plugins: [vueJsx()],
        test: {
          name: 'web',
          environment: 'jsdom',
          include: ['web/**/*.test.ts'],
        },
      },
    ],
  },
})
