import type { StorybookConfig } from '@storybook/vue3-vite'
import { mergeConfig } from 'vite'
import { getLibmediaFsAllow } from '../plugins/localLibmedia'

const config: StorybookConfig = {
  viteFinal: config => mergeConfig(config, {
    server: { fs: { allow: getLibmediaFsAllow() } },
  }),
  stories: ['../src/**/*.stories.@(ts|tsx)'],
  addons: [
    '@storybook/addon-docs',
    '@storybook/addon-a11y',
    '@storybook/addon-vitest',
  ],
  framework: {
    name: '@storybook/vue3-vite',
    options: {
      builder: {
        viteConfigPath: '.storybook/vite.config.ts',
      },
    },
  },
}

export default config
