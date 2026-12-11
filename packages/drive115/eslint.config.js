import { baseConfig } from '@115master/eslint-config'

export default baseConfig.append({
  name: 'drive115/pro-encoding',
  files: ['src/clients/*/**/*.ts'],
  ignores: ['**/__tests__/**', '**/*.test.*'],
  rules: {
    'no-restricted-properties': ['error', {
      property: 'm115_encode',
      message: '请用 BaseApiClient.proApiEncodeData() 统一生成 Pro 请求参数。',
    }],
  },
})
