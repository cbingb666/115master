import { baseConfig, DEEP_PACKAGE_IMPORT_PATTERNS, tailwindConfig } from '@115master/eslint-config'

export default baseConfig.append(...tailwindConfig, {
  name: 'monkey/drive-error-action',
  files: ['src/**/*.{ts,tsx,vue}'],
  ignores: ['**/__tests__/**', '**/*.test.*'],
  rules: {
    'no-restricted-properties': [
      'error',
      { property: 'CaptchaRequired', message: '请使用 error.action === "verify" 判断验证操作。' },
      { property: 'SessionExpired', message: '请使用 error.action === "relogin" 判断重新登录。' },
    ],
  },
}, {
  name: 'monkey/import-boundaries',
  files: ['src/**/*.{ts,tsx,vue}'],
  ignores: ['**/__tests__/**', '**/*.test.*'],
  rules: {
    'no-restricted-imports': ['error', {
      paths: [
        {
          name: 'vite-plugin-monkey',
          importNames: ['cdn'],
          message: '禁止直接使用 vite-plugin-monkey 的 cdn，请通过 @115master/shared/cdn 的 npmCdnUrl + withSriHash 配合 pinnedCdn 声明固定校验的 CDN 依赖。',
        },
        {
          name: '@115master/player-features',
          importNames: ['decodeSubtitleText', 'convertToUtf8Blob'],
          message: 'apps/monkey 源码禁止直接导入 @115master/player-features 的默认字幕解码器（会绕过油猴 loadESM 沙箱加载），请改用 @/utils/encoding。',
        },
      ],
      patterns: DEEP_PACKAGE_IMPORT_PATTERNS,
    }],
  },
}, {
  name: 'monkey/icon-boundary',
  files: ['src/**/*.{ts,tsx}'],
  ignores: ['src/icons/icon.tsx', '**/__tests__/**', '**/*.test.*'],
  rules: {
    'no-restricted-imports': ['error', {
      paths: [
        {
          name: '@iconify/vue',
          importNames: ['Icon'],
          message: '业务图标必须从 @/icons 导入；仅 icons/icon.tsx 可以适配 @iconify/vue。',
        },
        {
          name: 'vite-plugin-monkey',
          importNames: ['cdn'],
          message: '禁止直接使用 vite-plugin-monkey 的 cdn，请通过 @115master/shared/cdn 的 npmCdnUrl + withSriHash 配合 pinnedCdn 声明固定校验的 CDN 依赖。',
        },
        {
          name: '@115master/player-features',
          importNames: ['decodeSubtitleText', 'convertToUtf8Blob'],
          message: 'apps/monkey 源码禁止直接导入 @115master/player-features 的默认字幕解码器（会绕过油猴 loadESM 沙箱加载），请改用 @/utils/encoding。',
        },
      ],
      patterns: DEEP_PACKAGE_IMPORT_PATTERNS,
    }],
  },
})
