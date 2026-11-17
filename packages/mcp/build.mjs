import { chmod, copyFile, mkdir } from 'node:fs/promises'
import process from 'node:process'
import { build, context } from 'esbuild'

async function main() {
  await mkdir('dist', { recursive: true })
  const options = {
    entryPoints: ['src/cli.ts'],
    outfile: 'dist/cli.js',
    bundle: true,
    platform: 'node',
    target: 'node22',
    format: 'esm',
    external: ['@modelcontextprotocol/*', '@napi-rs/keyring', 'tough-cookie'],
    banner: { js: '#!/usr/bin/env node\nimport { createRequire as __createRequire } from "node:module"; const require = __createRequire(import.meta.url);' },
  }
  if (process.argv.includes('--watch')) {
    const compiler = await context(options)
    await compiler.rebuild()
    await compiler.watch()
  }
  else {
    await build(options)
  }
  await chmod('dist/cli.js', 0o755)
  await copyFile('../../LICENSE', 'LICENSE')
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
