import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
// eslint-disable-next-line test/no-import-node-test
import { after, before, test } from 'node:test'
import { fileURLToPath } from 'node:url'

const script = fileURLToPath(new URL('./storybook-explicit-tests.mjs', import.meta.url))
const directory = await mkdtemp(join(tmpdir(), 'storybook-selection-'))
const manifest = join(directory, 'inertness.json')
const stories = ['first', 'second', 'third'].map(id => ({ id, tests: [] }))

before(async () => {
  await writeFile(manifest, JSON.stringify({ name: 'Fixture', stories }))
})

after(async () => {
  await rm(directory, { recursive: true, force: true })
})

function run(...args) {
  return spawnSync(process.execPath, [script, 'inertness', manifest, '--list', ...args], {
    encoding: 'utf8',
  })
}

test('listing without IDs preserves the full suite and its navigation pairs', () => {
  const result = run()
  assert.equal(result.status, 0, result.stderr)
  assert.deepEqual(JSON.parse(result.stdout), [
    { id: 'first', via: 'second' },
    { id: 'second', via: 'third' },
    { id: 'third', via: 'first' },
  ])
})

test('a single ID keeps its original navigation neighbor', () => {
  const result = run('second')
  assert.equal(result.status, 0, result.stderr)
  assert.deepEqual(JSON.parse(result.stdout), [{ id: 'second', via: 'third' }])
})

test('multiple IDs retain manifest order and run each parent once', () => {
  const result = run('third', 'first', 'third')
  assert.equal(result.status, 0, result.stderr)
  assert.deepEqual(JSON.parse(result.stdout), [
    { id: 'first', via: 'second' },
    { id: 'third', via: 'first' },
  ])
})

test('unknown IDs fail before starting Storybook instead of running the full suite', () => {
  const result = run('first', 'missing')
  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /Unknown parent Story ID: missing/)
  assert.equal(result.stdout, '')
})

test('an ID prefix is not treated as a matching parent', () => {
  const result = run('fir')
  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /Unknown parent Story ID: fir/)
})

test('static index validation remains separate from inertness selection', async () => {
  const index = join(directory, 'index.json')
  await writeFile(index, JSON.stringify({
    entries: Object.fromEntries(stories.map(story => [story.id, { type: 'story', subtype: 'story' }])),
  }))
  const result = spawnSync(process.execPath, [script, 'index', manifest, index], { encoding: 'utf8' })
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /explicit test entries are present/)
})
