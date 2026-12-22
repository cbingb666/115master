import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { env, execPath } from 'node:process'
import comment from './comment-pr-test-build.mjs'
import { createZip, defaultR2Env, merge, merge7, setup } from './pr-build-fixture.mjs'
import { extractZipFile } from './pr-build-r2.mjs'
import { readArtifacts, RELEASE_ROOT, SCRIPT_FILES, verifyArtifacts } from './userscript-artifacts.mjs'

const dist = 'apps/monkey/dist'
const { version } = JSON.parse(readFileSync('apps/monkey/package.json', 'utf8'))
const [major, minor, patch] = version.split('.')
const next = `${major}.${minor}.${Number(patch) + 1}`
const stableIcon = `data:image/svg+xml;base64,${readFileSync('apps/monkey/src/assets/logo.svg', 'base64')}`
const clean = Object.fromEntries(Object.entries(env).filter(([key]) => !/^(?:PR_BUILD_|PREVIEW_BUILD_|R2_)/.test(key)))

function build(channel, args, variables, expected) {
  const options = { env: { ...clean, ...variables }, stdio: 'inherit' }
  execFileSync('pnpm', args, options)
  execFileSync(execPath, ['.github/scripts/userscript-artifacts.mjs', channel], options)
  const files = readArtifacts(dist, channel === 'cdn')
  assert.equal(verifyArtifacts(files, expected), expected.version)
  for (const name of ['115master.user.js', '115master-magnet.user.js']) {
    const code = files[name].toString()
    execFileSync(execPath, ['--check', '--input-type=commonjs'], { input: code })
    assert.ok(code.includes(name.includes('-magnet') ? '选择位置下载' : 'masterMagnet'), `${name} missing handoff module`)
    assert.ok(!code.includes('录入配对码'))
    if (name === '115master.user.js') {
      const installer = code.match(/data:application\/zip;base64,([\w+/=]+)/)?.[1]
      if (channel === 'pr') {
        assert.ok(installer, 'PR missing bundled helper')
        const helper = extractZipFile(Buffer.from(installer, 'base64'), '115master-magnet.user.js')
        assert.deepEqual(helper, files['115master-magnet.user.js'])
      }
      else {
        assert.equal(installer, undefined)
        assert.ok(code.slice(code.indexOf('// ==/UserScript==')).includes(`${expected.base}/115master-magnet.user.js`), 'Wrong preferences installer')
      }
    }
    else {
      assert.ok(code.includes('data-ui-toast-host-isolated'))
      assert.ok(code.includes('一键下载'))
      assert.ok(!code.includes('授权并下载'))
      assert.ok(!/^\/\/ @require/m.test(code), 'Helper must work without remote scripts')
      assert.ok(!code.includes('box-shadow:0 8px 32px #1113'))
      assert.ok(!/^\/\/ @(?:connect|grant\s+GM[._](?:xmlhttpRequest|cookie))/im.test(code))
    }
    if (channel === 'stable' || channel === 'cdn')
      assert.equal(code.match(/^\/\/ @icon\s+(\S+)/m)?.[1], stableIcon)
    const truncated = { ...files, [name]: files[name.replace('.user.js', '.meta.js')] }
    assert.throws(() => verifyArtifacts(truncated, expected), /empty script/)
  }
  for (const name of SCRIPT_FILES) {
    const incomplete = { ...files }
    delete incomplete[name]
    assert.throws(() => verifyArtifacts(incomplete, expected), /missing/i)
  }
  return files
}

const stable = { version, base: `${RELEASE_ROOT}/latest/download` }
const normal = build('stable', ['build'], {}, stable)
const release = build('cdn', ['--filter', '@115master/monkey', 'build:cdn'], {}, stable)
assert.notDeepEqual(release['115master.user.js'], normal['115master.user.js'])
assert.deepEqual(release['115master-magnet.user.js'], normal['115master-magnet.user.js'])

const prBase = `${defaultR2Env.R2_PUBLIC_BASE_URL}/pr/404/${merge7}`
const pr = build('pr', ['exec', 'turbo', 'run', 'build', '--filter=@115master/monkey...'], {
  PR_BUILD_PUBLIC_BASE_URL: defaultR2Env.R2_PUBLIC_BASE_URL,
  PR_BUILD_NUMBER: '404',
  PR_BUILD_RUN_NUMBER: '7',
  PR_BUILD_SHA: merge,
  PR_BUILD_BASE_VERSION: version,
}, { version: `${next}-pr.404.7`, marker: `[PR #404 · ${merge7}]`, badge: 'PR', base: prBase })

/** Exercise the trusted workflow_run handler with actual bundles, without network access. */
const state = setup({
  comments: [{ id: 99, user: { login: 'github-actions[bot]' }, body: '<!-- 115master-pr-test-build run:122 attempt:1 -->' }],
  zipData: createZip(Object.entries(pr).map(([name, content]) => ({ name, content }))),
})
await comment(state)
assert.equal(state.uploads.length, 4)
for (const name of SCRIPT_FILES) {
  const upload = state.uploads.find(item => item.url === `${defaultR2Env.R2_ENDPOINT}/${defaultR2Env.R2_BUCKET}/pr/404/${merge7}/${name}`)
  assert.equal(upload?.init.method, 'PUT')
  assert.deepEqual(upload.init.body, pr[name])
}
assert.equal(state.writes.length, 1)
const [edit] = state.writes
assert.equal(edit.action, 'update')
assert.equal(edit.comment_id, 99)
for (const name of ['115master', '115master-magnet'])
  assert.ok(edit.body.includes(`](${prBase}/${name}.user.js)`))
assert.ok(edit.body.includes('](https://github.com/owner/repo/actions/runs/123/artifacts/789)'))
console.log('Verified four R2 PUTs, original comment, both install links and ZIP (isolated)')

/** Leave PRE in dist for the Blocking CI artifact upload. */
const sha = env.GITHUB_SHA || execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
const run = env.GITHUB_RUN_NUMBER || '1'
const preview = build('preview', ['build'], {
  PREVIEW_BUILD_RUN_NUMBER: run,
  PREVIEW_BUILD_SHA: sha,
}, { version: `${next}-canary.${run}`, marker: `[Preview · ${sha.slice(0, 7)}]`, badge: 'PRE', base: `${RELEASE_ROOT}/download/preview` })
for (const name of SCRIPT_FILES)
  assert.throws(() => verifyArtifacts({ ...release, [name]: preview[name] }, stable))
