import { Buffer } from 'node:buffer'
import { readFileSync } from 'node:fs'
import process from 'node:process'
import { defineConfig } from 'vite'
import monkey from 'vite-plugin-monkey'
import pkg from './package.json' with { type: 'json' }
import { resolveBuildVariant } from './plugins/build-variant.ts'
import { tailwindcss } from './plugins/tailwind.ts'

const description = '点击单条磁力或 ED2K 链接，核对后交给 115Master、复制或原生打开。'
const file = '115master-magnet'
const logoSvgSource = readFileSync('src/assets/logo.svg', 'utf8')
const variant = resolveBuildVariant(process.env, {
  file,
  description,
  homepage: pkg.homepage,
  pkgVersion: pkg.version,
  logoSvgSource,
})
const base = `${pkg.homepage}/releases/latest/download/${file}`
export default defineConfig({
  build: { emptyOutDir: false, minify: true, target: 'es2022' },
  plugins: [tailwindcss(), monkey({
    entry: 'src/magnetHelper/main.ts',
    userscript: {
      'name': '115Master Magnet Helper',
      'icon': variant?.iconDataUrl ?? `data:image/svg+xml;base64,${Buffer.from(logoSvgSource).toString('base64')}`,
      'namespace': '115Master',
      'version': variant?.version ?? pkg.version,
      'description': variant?.description ?? description,
      'match': ['http://*/*', 'https://*/*'],
      'noframes': true,
      'run-at': 'document-start',
      'inject-into': 'content',
      'sandbox': 'DOM',
      'downloadURL': variant?.downloadURL ?? `${base}.user.js`,
      'updateURL': variant?.updateURL ?? `${base}.meta.js`,
    },
    build: { fileName: `${file}.user.js`, metaFileName: `${file}.meta.js` },
  })],
})
