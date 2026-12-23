import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
// oxlint-disable-next-line vitest/no-import-node-test -- CI runs these checks with node --test.
import { test } from 'node:test'

function writeSecretFile(path, content, mode = 0o600) {
  writeFileSync(path, content, { mode })
  if (process.platform !== 'win32')
    chmodSync(path, mode)
}

test('ThePornDB CLI reads unified credentials.env, respects env precedence, and fails closed without leaking values', (t) => {
  const root = mkdtempSync(join(tmpdir(), '115master-theporndb-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))

  const scripts = join(root, 'scripts')
  mkdirSync(scripts)
  copyFileSync(new URL('../../scripts/theporndb.mjs', import.meta.url), join(scripts, 'theporndb.mjs'))

  const movieSourceDir = join(root, 'node_modules/@115master/movie-source')
  mkdirSync(movieSourceDir, { recursive: true })
  writeFileSync(join(movieSourceDir, 'package.json'), JSON.stringify({
    name: '@115master/movie-source',
    type: 'module',
    exports: {
      '.': './index.js',
      './service': './service.js',
    },
  }))
  writeFileSync(join(movieSourceDir, 'index.js'), 'export class ThePornDBError extends Error {}\n')
  writeFileSync(join(movieSourceDir, 'service.js'), `
    export function createMovieSourceClient(_id, { apiKey }) {
      return { testConnection: () => apiKey === 'fake-key' ? 'connected' : 'unauthorized' }
    }
  `)

  const nodeRuntimePkg = join(root, 'packages/node-runtime')
  mkdirSync(join(nodeRuntimePkg, 'src'), { recursive: true })
  writeFileSync(join(nodeRuntimePkg, 'package.json'), JSON.stringify({
    name: '@115master/node-runtime',
    type: 'module',
    exports: { './credentials': './src/credentials.ts' },
  }))
  copyFileSync(
    new URL('../../packages/node-runtime/src/credentials.ts', import.meta.url),
    join(nodeRuntimePkg, 'src/credentials.ts'),
  )
  symlinkSync(nodeRuntimePkg, join(root, 'node_modules/@115master/node-runtime'), 'dir')

  const xdg = join(root, 'xdg')
  const credsDir = join(xdg, '115master')
  const credsFile = join(credsDir, 'credentials.env')

  function check(env, expected) {
    const result = spawnSync(process.execPath, ['theporndb.mjs'], {
      cwd: scripts,
      env: { HOME: root, USERPROFILE: root, XDG_CONFIG_HOME: xdg, ...env },
      encoding: 'utf8',
      timeout: 5000,
    })
    assert.equal(result.stderr, '')
    assert.equal(result.status, expected.error ? 1 : 0)
    assert.deepEqual(JSON.parse(result.stdout), expected)
    assert(!result.stdout.includes('fake-key'))
  }

  const missing = { error: 'MISSING_API_KEY' }

  // Legacy .env.local in repo root is ignored.
  writeFileSync(join(root, '.env.local'), 'THEPORNDB_API_KEY="fake-key"\n')
  check({}, missing)

  mkdirSync(credsDir, { recursive: true })
  mkdirSync(credsFile)
  check({}, missing)
  rmSync(credsFile, { recursive: true })

  if (process.platform !== 'win32') {
    writeSecretFile(credsFile, 'THEPORNDB_API_KEY=\'fake-key\'\n', 0o644)
    check({}, missing)
  }

  writeSecretFile(credsFile, 'THEPORNDB_API_KEY="  fake-key  "\n', 0o600)
  check({}, { status: 'connected' })
  check({ THEPORNDB_API_KEY: ' ' }, missing)
  check({ THEPORNDB_API_KEY: 'other-key' }, { error: 'UNAUTHORIZED' })

  const customFile = join(root, 'custom.env')
  writeSecretFile(customFile, 'THEPORNDB_API_KEY=\'fake-key\'\n', 0o600)
  check({ MASTER_115_CREDENTIALS_FILE: customFile, XDG_CONFIG_HOME: join(root, 'empty-xdg') }, { status: 'connected' })
})
