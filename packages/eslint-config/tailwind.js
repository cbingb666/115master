import tailwind from 'eslint-plugin-tailwindcss'

const TAILWIND_FILES = ['**/*.?([cm])[jt]s?(x)', '**/*.vue']

/** tailwind 规则配置 */
export const tailwindConfig = [
  ...tailwind.configs['flat/recommended'].map(config => ({
    ...config,
    files: config.files ?? TAILWIND_FILES,
  })),
  {
    files: TAILWIND_FILES,
    settings: {
      tailwindcss: {
        // 使用原始值而非 `{}`，避免 synckit Worker 反序列化出新对象导致 Tailwind v4 设计系统缓存每次失效。
        config: false,
      },
    },
    rules: {
      'tailwindcss/no-custom-classname': 'off',
    },
  },
]

export default tailwindConfig
