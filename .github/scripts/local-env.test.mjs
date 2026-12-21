import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
// oxlint-disable-next-line vitest/no-import-node-test -- CI runs these checks with node --test.
import { test } from 'node:test'
import { pathToFileURL } from 'node:url'

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), '115master-env-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const scripts = join(root, 'scripts')
  mkdirSync(scripts)
  copyFileSync(new URL('../../scripts/local-env.mjs', import.meta.url), join(scripts, 'local-env.mjs'))
  return { root, scripts, file: join(root, '.env.local') }
}

test('selects and trims requested keys without overwriting process values or exporting file values', async (t) => {
  const { scripts, file } = fixture(t)
  writeFileSync(file, 'FIRST="  fake#key  " # comment\nSECOND=file\nEMPTY=file\nOTHER=ignored\n')
  t.mock.property(process, 'env', { SECOND: '  process  ', EMPTY: '' })
  const { readLocalEnv } = await import(pathToFileURL(join(scripts, 'local-env.mjs')))
  assert.deepEqual(readLocalEnv(['FIRST', 'SECOND', 'EMPTY']), { FIRST: 'fake#key', SECOND: 'process', EMPTY: '' })
  assert.equal(process.env.FIRST, undefined)
  assert.equal(process.env.OTHER, undefined)
  assert.equal(process.env.SECOND, '  process  ')
})

test('ThePornDB reads the project key from another directory and reports missing keys without exposing values', (t) => {
  const { root, scripts, file } = fixture(t)
  copyFileSync(new URL('../../scripts/theporndb.mjs', import.meta.url), join(scripts, 'theporndb.mjs'))
  const pkgDir = join(root, 'node_modules/@115master/movie-source')
  mkdirSync(pkgDir, { recursive: true })
  writeFileSync(join(pkgDir, 'package.json'), JSON.stringify({
    name: '@115master/movie-source',
    type: 'module',
    exports: {
      '.': './index.js',
      './service': './service.js',
    },
  }))
  writeFileSync(join(pkgDir, 'index.js'), 'export class ThePornDBError extends Error {}\n')
  writeFileSync(join(pkgDir, 'service.js'), `
    export function createMovieSourceClient(_id, { apiKey }) {
      return { testConnection: () => apiKey === 'fake-key' ? 'connected' : 'unauthorized' }
    }
  `)

  function check(env, expected) {
    const result = spawnSync(process.execPath, ['theporndb.mjs'], {
      cwd: scripts,
      env: { HOME: root, USERPROFILE: root, ...env },
      encoding: 'utf8',
      timeout: 5000,
    })
    assert.equal(result.stderr, '')
    assert.equal(result.status, expected.error ? 1 : 0)
    assert.deepEqual(JSON.parse(result.stdout), expected)
  }

  const missing = { error: 'MISSING_API_KEY' }
  check({}, missing)
  mkdirSync(file)
  check({}, missing)
  rmSync(file, { recursive: true })
  writeFileSync(file, 'THEPORNDB_API_KEY="  fake-key  "\n')
  check({}, { status: 'connected' })
  check({ THEPORNDB_API_KEY: ' ' }, missing)
  check({ THEPORNDB_API_KEY: 'other-key' }, { error: 'UNAUTHORIZED' })
})
