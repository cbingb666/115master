import assert from 'node:assert/strict'
import { globSync, readFileSync } from 'node:fs'
// oxlint-disable-next-line vitest/no-import-node-test -- CI runs these checks with node --test.
import { test } from 'node:test'

const root = new URL('../../', import.meta.url)

for (const pkg of ['apps/monkey', 'packages/player-ui', 'packages/ui']) {
  test(`${pkg} 使用公共样式和动效偏好`, () => {
    const files = globSync(`${pkg}/src/**/*.{css,vue,ts,tsx}`, {
      cwd: root,
      exclude: ['**/__tests__/**', '**/*.test.*', '**/*.stories.*', '**/*.d.ts'],
    })
    for (const path of files) {
      const file = path.replaceAll('\\', '/')
      const source = readFileSync(new URL(file, root), 'utf8')
        .replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, '')
      assert.doesNotMatch(source, /(?<![\w-])(?:z-index|zIndex)['"]?\s*:\s*['"]?-?\d|(?<![\w-])-?z-(?:\d+\b|\[-?\d+\])/, `${file} 请使用 ui-z-* 或 var(--ui-z-*)`)
      if (file !== 'packages/ui/src/styles/tokens.css')
        assert.doesNotMatch(source, /cubic-bezier\s*\(/, `${file} 请使用 var(--ui-ease-*)`)
      if (file !== 'packages/ui/src/motion.ts' && file !== 'packages/ui/src/styles/motion.css')
        assert.doesNotMatch(source, /prefers-reduced-motion/, `${file} 请使用 useReducedMotion() 或 motion-reduce / motion-safe 变体`)
      assert.doesNotMatch(source, /oklch\(\s*var\(--color-/, `${file} 请直接使用 var(--color-*)`)
      if (pkg !== 'packages/ui')
        assert.doesNotMatch(source, /@(?:plugin\s+['"]daisyui|import\s+['"]tailwindcss)/, `${file} 请复用 @115master/ui/styles.css`)
    }
  })
}
