import { baseConfig } from '@115master/eslint-config'

const HEADLESS_BOUNDARY_MESSAGE = '@115master/media-library 必须保持纯 TypeScript 无 UI 包边界，禁止引入 Vue、DOM 或 GM_* 宿主 API。'
const CORE_NO_BROWSER_GLOBAL_MESSAGE = '@115master/media-library 核心模块必须保持存储与宿主无关，禁止直接访问 indexedDB 或 BroadcastChannel，仅 ./idb 适配器可使用 indexedDB。'

const BASE_RESTRICTED_GLOBALS = [
  { name: 'window', message: HEADLESS_BOUNDARY_MESSAGE },
  { name: 'document', message: HEADLESS_BOUNDARY_MESSAGE },
  { name: 'localStorage', message: HEADLESS_BOUNDARY_MESSAGE },
  { name: 'sessionStorage', message: HEADLESS_BOUNDARY_MESSAGE },
  { name: 'GM_xmlhttpRequest', message: HEADLESS_BOUNDARY_MESSAGE },
  { name: 'GM_getValue', message: HEADLESS_BOUNDARY_MESSAGE },
  { name: 'GM_setValue', message: HEADLESS_BOUNDARY_MESSAGE },
  { name: 'GM_info', message: HEADLESS_BOUNDARY_MESSAGE },
  { name: 'unsafeWindow', message: HEADLESS_BOUNDARY_MESSAGE },
]

export default baseConfig.append({
  name: '115master/media-library-headless-boundary',
  files: ['src/**/*.ts'],
  ignores: ['src/**/*.test.ts'],
  rules: {
    'no-restricted-imports': ['error', {
      paths: [
        { name: 'vue', message: HEADLESS_BOUNDARY_MESSAGE },
        { name: 'pinia', message: HEADLESS_BOUNDARY_MESSAGE },
        { name: 'vue-router', message: HEADLESS_BOUNDARY_MESSAGE },
        { name: '@vueuse/core', message: HEADLESS_BOUNDARY_MESSAGE },
        { name: '@115master/ui', message: HEADLESS_BOUNDARY_MESSAGE },
        { name: '@115master/drive115', message: HEADLESS_BOUNDARY_MESSAGE },
        { name: 'better-sqlite3', message: HEADLESS_BOUNDARY_MESSAGE },
      ],
      patterns: [
        { regex: '^vite-plugin-monkey(?:/|$)', message: HEADLESS_BOUNDARY_MESSAGE },
      ],
    }],
    'no-restricted-globals': ['error', ...BASE_RESTRICTED_GLOBALS],
  },
}).append({
  name: '115master/media-library-core-no-browser-globals',
  files: ['src/**/*.ts'],
  ignores: [
    'src/idbStore.ts',
    'src/legacy/**',
    'src/**/*.test.ts',
  ],
  rules: {
    'no-restricted-globals': [
      'error',
      ...BASE_RESTRICTED_GLOBALS,
      { name: 'indexedDB', message: CORE_NO_BROWSER_GLOBAL_MESSAGE },
      { name: 'BroadcastChannel', message: CORE_NO_BROWSER_GLOBAL_MESSAGE },
    ],
  },
})
