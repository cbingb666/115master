import { Buffer } from 'node:buffer'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { basename, resolve } from 'node:path'
import process from 'node:process'
import { build } from 'esbuild'
import { compare } from './run.mjs'

const root = resolve(import.meta.dirname, '../../..')
const adapter = 'apps/monkey/src/utils/clipper/demuxerTsNew.ts'
const revision = '2765c291e54a5caddc906a420a5ac442c5a2e5fc'
const oldSource = execFileSync('git', ['show', `${revision}:${adapter}`], { cwd: root, encoding: 'utf8' })
globalThis.self = globalThis

/** Resolve the old CDN import locally so both modules and all input bytes are ready before timing. */
async function bundle(source, legacy) {
  const dependency = legacy ? '@cbingbing/demuxer' : '@115master/demuxer/video'
  const result = await build({
    stdin: {
      contents: `${source}\nimport * as implementation from '${dependency}'; export function create(options) { return new DemuxerTsNew(options, implementation) }`,
      loader: 'ts',
      resolveDir: resolve(root, 'packages/demuxer'),
    },
    write: false,
    bundle: true,
    format: 'esm',
    platform: 'browser',
    target: legacy ? 'esnext' : 'es2020',
    define: { 'import.meta.env.PROD': 'true' },
    plugins: [{
      name: 'local-measurement',
      setup(builder) {
        builder.onResolve({ filter: /^@\/utils\/logger$/ }, () => ({ path: resolve(root, 'apps/monkey/src/utils/logger.ts') }))
        builder.onResolve({ filter: /^@\/\.\.\/package\.json$/ }, () => ({ path: resolve(root, 'apps/monkey/package.json') }))
        // Stub legacy CDN helpers imported by historical commit 2765c291 for local benchmarking.
        builder.onResolve({ filter: /^@\/(constants\/cdn|utils\/(cdn|loadESM))$/ }, args => ({ path: args.path, namespace: 'shell' }))
        builder.onLoad({ filter: /.*/, namespace: 'shell' }, () => ({
          contents: 'export const npmCdnModule = () => ({}), createCdnModuleLoader = () => () => {}, loadESM = () => {};',
        }))
      },
    }],
  })
  return result.outputFiles[0].text
}

async function inChrome(files, oldSourceCode, newSourceCode) {
  const require = createRequire(resolve(root, 'apps/monkey/package.json'))
  const { chromium } = require('playwright')
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH })
  try {
    const page = await browser.newPage()
    const origin = 'http://demux.localhost'
    const modules = { '/old.js': oldSourceCode, '/new.js': newSourceCode, '/run.js': readFileSync(new URL('./run.mjs', import.meta.url), 'utf8') }
    await page.route(`${origin}/**`, (route) => {
      const path = new URL(route.request().url()).pathname
      if (path in modules)
        return route.fulfill({ contentType: 'application/javascript', body: modules[path] })
      return route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Demux benchmark</title>' })
    })
    await page.goto(origin)
    for (const file of files) {
      const result = await page.evaluate(async (base64) => {
        const [{ create: old }, { create: current }, { compare }] = await Promise.all([
          import('/old.js'),
          import('/new.js'),
          import('/run.js'),
        ])
        return compare(old, current, Uint8Array.from(atob(base64), ch => ch.charCodeAt(0)))
      }, readFileSync(file).toString('base64'))
      report(file, browser.version(), result)
    }
  }
  finally {
    await browser.close()
  }
}

function report(file, runtime, result) {
  console.log(JSON.stringify({ file: basename(file), runtime, ...result }))
  if (process.argv.includes('--require-10x') && result.speedup < 10)
    process.exitCode = 1
}

async function main() {
  const oldSourceCode = await bundle(oldSource, true)
  const newSourceCode = await bundle(readFileSync(resolve(root, adapter), 'utf8'), false)
  const files = process.argv.slice(2).filter(arg => !arg.startsWith('--'))
  if (!files.length) {
    files.push(
      resolve(root, 'apps/monkey/dev/mock/public/mock-assets/liquid-spectrum-360p-0.mpegts'),
      resolve(root, 'apps/monkey/src/utils/clipper/__tests__/fixtures/timeline/segment-00.mpegts'),
    )
  }

  if (process.argv.includes('--browser')) {
    await inChrome(files, oldSourceCode, newSourceCode)
  }
  else {
    const load = async source => (await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`)).create
    const old = await load(oldSourceCode)
    const current = await load(newSourceCode)
    for (const file of files)
      report(file, process.version, compare(old, current, readFileSync(file)))
  }
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
