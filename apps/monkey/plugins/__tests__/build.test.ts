import { readFileSync } from 'node:fs'
import { build, createServer, resolveConfig } from 'vite'
import { assert, expect, it } from 'vitest'
import { tailwindcss } from '../tailwind.ts'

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

it('serves the file browser and playlist gradients without nested conditions on pseudo-elements', async () => {
  const server = await createServer({
    configFile: false,
    logLevel: 'silent',
    plugins: [tailwindcss()],
    server: { middlewareMode: true, watch: null, hmr: false },
    optimizeDeps: { noDiscovery: true },
  })
  try {
    const result = await server.transformRequest('/src/styles/main.css?direct')
    assert(result)
    const gradients = result.code.match(/[^{}]*::?before\s*\{[^{}]*background-image:\s*linear-gradient\([^;{}]*color-mix\(/g) ?? []
    expect(gradients.some(rule => rule.includes('.ui-dialog__immersive-header'))).toBe(true)
    expect(gradients.some(rule => rule.includes('.ui-panel-scroll-frame__header'))).toBe(true)
  }
  finally {
    await server.close()
  }
})

async function minifyStyles(input: string) {
  const { build: { cssTarget } } = await resolveConfig({}, 'build')
  const result = await build({
    configFile: false,
    logLevel: 'silent',
    plugins: [tailwindcss()],
    build: {
      write: false,
      cssTarget,
      rolldownOptions: { input },
    },
  })
  assert('output' in result)
  const css = result.output.find(asset => asset.type === 'asset' && asset.fileName.endsWith('.css'))
  assert(css?.type === 'asset')
  return css.source
}

it('preserves the application motion override when minifying the torrent scroll fade', async () => {
  const css = await minifyStyles('src/components/CloudDownload/CloudDownload.css')
  expect(css, '将 @variant motion-reduce 放在宿主选择器上，再嵌套 &::after')
    .toMatch(/\.app-cloud-download-torrent-settings[^{}]*data-ui-motion=["']?reduce[^{}]*::?after\s*\{[^}]*animation-range/)
})

it('keeps the library backdrop scroll timeline outside the animation shorthand', async () => {
  const css = await minifyStyles('src/pages/library/library.css')
  expect(css, '浏览器会丢弃包含 scroll() 的 animation 简写，导致吸顶背景始终透明')
    .toMatch(/\.lib-list-filters::?before\s*\{[^{}]*animation-timeline:\s*scroll\(/)
})
