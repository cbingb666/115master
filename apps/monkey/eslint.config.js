import { baseConfig, tailwindConfig } from '@115master/eslint-config'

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
  name: 'monkey/icon-boundary',
  files: ['src/**/*.{ts,tsx}'],
  ignores: ['src/icons/icon.tsx'],
  rules: {
    'no-restricted-imports': ['error', {
      paths: [{
        name: '@iconify/vue',
        importNames: ['Icon'],
        message: '业务图标必须从 @/icons 导入；仅 icons/icon.tsx 可以适配 @iconify/vue。',
      }],
    }],
  },
})
