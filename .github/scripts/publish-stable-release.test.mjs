import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import { readFileSync } from 'node:fs'
// oxlint-disable-next-line vitest/no-import-node-test -- CI runs these checks with node --test.
import test from 'node:test'
import { entries, merge7 } from './pr-build-fixture.mjs'
import { publishStableRelease } from './publish-stable-release.mjs'
import { RELEASE_ROOT } from './userscript-artifacts.mjs'

const files = Object.fromEntries(entries.map(({ name, content }) => [name, Buffer.from(content
  .replaceAll(`https://pr-builds.example.com/pr/404/${merge7}`, `${RELEASE_ROOT}/latest/download`)
  .replace(`[PR #404 · ${merge7}] `, '')
  .replace(/base64,\S+/, `base64,${readFileSync('apps/monkey/src/assets/logo.svg', 'base64')}`)
  .replace('-pr.404.7', ''))]))

function isolatedRelease({ fail, corrupt, lost } = {}) {
  const actions = []
  const assets = []
  let draft = true
  const repos = {
    async createRelease(input) {
      assert.equal(input.draft, true)
      assert.equal(input.tag_name, 'v2.2.1')
      actions.push('draft')
      return { data: { id: 1, draft, tag_name: input.tag_name } }
    },
    async uploadReleaseAsset({ name, data }) {
      if (name === fail)
        throw new Error('upload failed')
      actions.push(name)
      assets.push(data)
      return { data: { name, id: assets.length, size: data.length, state: 'uploaded' } }
    },
    async getReleaseAsset({ asset_id }) {
      const data = assets[asset_id - 1]
      return { data: corrupt === asset_id ? Buffer.alloc(data.length) : data }
    },
    async updateRelease(input) {
      assert.equal(input.draft, false)
      assert.equal(input.prerelease, false)
      assert.equal(input.release_id, 1)
      actions.push('published')
      draft = false
      if (lost)
        throw new Error('response lost')
      return { data: { draft, tag_name: input.tag_name } }
    },
    async getRelease() {
      return { data: { id: 1, draft, tag_name: 'v2.2.1' } }
    },
    async deleteRelease({ release_id }) {
      assert.equal(release_id, 1)
      actions.push('rollback')
    },
  }
  return {
    actions,
    run: (input = files) => publishStableRelease({ github: { rest: { repos } }, repo: {}, files: input, version: '2.2.1', notes: 'test' }),
  }
}

test('stable release publishes only after all four assets round-trip', async () => {
  const state = isolatedRelease()
  await state.run()
  assert.deepEqual(state.actions, ['draft', ...Object.keys(files), 'published'])
})

test('missing or preview assets never create a stable draft', async () => {
  for (const name of Object.keys(files)) {
    const state = isolatedRelease()
    await assert.rejects(state.run({ ...files, [name]: undefined }), /Missing/)
    await assert.rejects(state.run(Object.fromEntries(Object.entries(files).map(([file, data]) =>
      [file, data.toString().replace('latest/download', 'download/preview')]))), /URL/)
    assert.deepEqual(state.actions, [])
  }
})

test('any failed or corrupted upload rolls back only this draft', async () => {
  for (const [i, name] of Object.keys(files).entries()) {
    for (const options of [{ fail: name }, { corrupt: i + 1 }]) {
      const state = isolatedRelease(options)
      await assert.rejects(state.run(), /upload failed|content mismatch/)
      assert.equal(state.actions.at(-1), 'rollback')
      assert.ok(!state.actions.includes('published'))
    }
  }
})

test('lost publish response never deletes a public release', async () => {
  const state = isolatedRelease({ lost: true })
  await assert.rejects(state.run(), /response lost/)
  assert.equal(state.actions.at(-1), 'published')
})
