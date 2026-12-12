import { readFileSync } from 'node:fs'
import tailwindcss from '@tailwindcss/vite'
import { build, resolveConfig } from 'vite'
import { assert, expect, it } from 'vitest'

it('resolves workspace packages through their published entries in Vite and TypeScript', async () => {
  const { resolve } = await resolveConfig({}, 'build')
  const tsconfig = JSON.parse(readFileSync(new URL('../../tsconfig.app.json', import.meta.url), 'utf8'))
  const paths = tsconfig.compilerOptions?.paths ?? {}
  const workspaceSource = /(?:^|[/\\])packages[/\\][^/\\]+[/\\]src(?:[/\\]|$)/
  for (const { replacement } of resolve.alias)
    expect(replacement, 'Vite 请使用 workspace 包导出，修改依赖后用 Turbo 构建').not.toMatch(workspaceSource)
  for (const target of Object.values<string[]>(paths).flat())
    expect(target, 'tsconfig 请使用 workspace 包导出的类型').not.toMatch(workspaceSource)
})

it('preserves the application motion override when minifying the torrent scroll fade', async () => {
  const { build: { cssTarget } } = await resolveConfig({}, 'build')
  const result = await build({
    configFile: false,
    logLevel: 'silent',
    plugins: [tailwindcss()],
    build: {
      write: false,
      cssTarget,
      rolldownOptions: { input: 'src/components/CloudDownload/CloudDownload.css' },
    },
  })
  assert('output' in result)
  const css = result.output.find(asset => asset.type === 'asset' && asset.fileName.endsWith('.css'))
  assert(css?.type === 'asset')
  expect(css.source, '将 @variant motion-reduce 放在宿主选择器上，再嵌套 &::after')
    .toMatch(/\.app-cloud-download-torrent-settings[^{}]*data-ui-motion=["']?reduce[^{}]*::?after\s*\{[^}]*animation-range/)
})
