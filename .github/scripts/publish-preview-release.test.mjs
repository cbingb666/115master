import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
// oxlint-disable-next-line vitest/no-import-node-test -- Keep workflow tests runnable with Node alone.
import test from 'node:test'
import {
  assertExpectedRepairEligibility,
  assertMonotonicPreviewVersion,
  collectChangesSinceStable,
  compareSemver,
  evaluatePreviewGate,
  extractVersionFromReleaseMetadata,
  formatPreviewReleaseBody,
  formatPreviewReleaseTitle,
  MAIN_REF,
  META_FILENAME,
  parsePreviewUserscriptHeader,
  preflightPreviewRelease,
  PREVIEW_TAG,
  publishPreviewRelease,
  readPublishedPreviewVersion,
  shouldPublishFromCiJobs,
  USERSCRIPT_FILENAME,
  validatePreviewArtifacts,
  verifyPreviewCommitAncestry,
} from './publish-preview-release.mjs'

const REPO_URL = 'https://github.com/cbingb666/115master'
const OLD_SHA = '1111111111111111111111111111111111111111'
const COMMIT_SHA = '2a0c95ed1234567890abcdef1234567890abcdef'

function buildSampleHeader({
  name = '115Master',
  namespace = '115Master',
  version = '2.3.2-canary.12',
  description = '[Preview · 2a0c95e] 115网盘脚本 | 超越所见',
  downloadURL = `${REPO_URL}/releases/download/preview/115master.user.js`,
  updateURL = `${REPO_URL}/releases/download/preview/115master.meta.js`,
} = {}) {
  return [
    '// ==UserScript==',
    `// @name         ${name}`,
    `// @namespace    ${namespace}`,
    `// @version      ${version}`,
    `// @description  ${description}`,
    `// @downloadURL  ${downloadURL}`,
    `// @updateURL    ${updateURL}`,
    '// ==/UserScript==',
  ].join('\n')
}

const HELPER_USER = '115master-magnet.user.js'
const HELPER_META = '115master-magnet.meta.js'

function helperHeader(header) {
  return header.replace('@name         115Master', '@name         115Master Magnet Helper')
    .replaceAll('/115master.', '/115master-magnet.')
}

function writeHelper(dir) {
  const header = helperHeader(readFileSync(join(dir, META_FILENAME), 'utf8'))
  writeFileSync(join(dir, HELPER_META), header)
  writeFileSync(join(dir, HELPER_USER), `${header}\nconsole.log("helper")\n`)
}

function createStatefulGithubMock({
  initialTagSha = null,
  initialRelease = null,
  initialAssets = [],
  compareResponses = {},
  failBefore,
  failAfter,
  failOnGetAsset,
} = {}) {
  let tagSha = initialTagSha
  let nextReleaseId = 100
  let nextAssetId = 300
  let release = initialRelease ? { ...initialRelease } : null
  const assets = new Map(initialAssets.map(a => [a.id, { ...a }]))
  const calls = []

  const maybeFailBefore = (op, detail) => {
    const err = failBefore?.(op, detail)
    if (err)
      throw err instanceof Error ? err : Object.assign(new Error(`Simulated pre-write 502 on ${op}`), { status: 502 })
  }

  const maybeFailAfter = (op, detail) => {
    const err = failAfter?.(op, detail)
    if (err)
      throw err instanceof Error ? err : Object.assign(new Error(`Simulated response-lost timeout on ${op}`), { status: 504 })
  }

  const github = {
    paginate: async (fn, params) => {
      if (fn === github.rest.repos.listReleases)
        return release ? [{ ...release }] : []
      if (fn === github.rest.repos.listReleaseAssets) {
        assert.equal(params.release_id, release?.id)
        return [...assets.values()].map(a => ({ ...a }))
      }
      return []
    },
    rest: {
      repos: {
        compareCommitsWithBasehead: async ({ basehead }) => {
          calls.push(['compare', basehead])
          const status = compareResponses[basehead]
          if (!status)
            throw new Error(`Unmocked compare basehead: ${basehead}`)
          if (status instanceof Error)
            throw status
          return { data: { status } }
        },
        getRelease: async ({ release_id }) => {
          calls.push(['getRelease', release_id])
          maybeFailBefore('getRelease', { release_id })
          if (release && release.id === release_id)
            return { data: { ...release } }
          throw Object.assign(new Error('Not Found'), { status: 404 })
        },
        getReleaseByTag: async ({ tag }) => {
          if (release && !release.draft && release.tag_name === tag)
            return { data: { ...release } }
          throw Object.assign(new Error('Not Found'), { status: 404 })
        },
        listReleases: async () => [],
        createRelease: async (params) => {
          calls.push(['createRelease', params.tag_name, params.prerelease, params.draft, params.make_latest])
          maybeFailBefore('createRelease', params)
          release = {
            id: ++nextReleaseId,
            tag_name: params.tag_name,
            target_commitish: params.target_commitish,
            name: params.name,
            body: params.body,
            prerelease: params.prerelease,
            draft: params.draft,
            html_url: `${REPO_URL}/releases/tag/${params.tag_name}`,
          }
          maybeFailAfter('createRelease', params)
          return { data: { ...release } }
        },
        listReleaseAssets: async () => [],
        getReleaseAsset: async ({ asset_id }) => {
          if (failOnGetAsset?.(asset_id))
            throw Object.assign(new Error('Asset download 502'), { status: 502 })
          const item = assets.get(asset_id)
          if (!item)
            throw Object.assign(new Error('Not Found'), { status: 404 })
          return { data: item.content }
        },
        uploadReleaseAsset: async (params) => {
          calls.push(['uploadReleaseAsset', params.release_id, params.name])
          maybeFailBefore('uploadReleaseAsset', params)
          if ([...assets.values()].some(a => a.name === params.name))
            throw Object.assign(new Error(`Asset already exists: ${params.name}`), { status: 422 })
          const id = ++nextAssetId
          const content = Buffer.isBuffer(params.data) ? params.data : Buffer.from(params.data)
          const created = { id, name: params.name, size: content.byteLength, state: 'uploaded', content }
          assets.set(id, created)
          maybeFailAfter('uploadReleaseAsset', { ...params, id })
          return { data: { ...created } }
        },
        updateReleaseAsset: async (params) => {
          calls.push(['updateReleaseAsset', params.asset_id, params.name])
          maybeFailBefore('updateReleaseAsset', params)
          const item = assets.get(params.asset_id)
          if (!item)
            throw Object.assign(new Error('Not Found'), { status: 404 })
          if ([...assets.values()].some(a => a.id !== params.asset_id && a.name === params.name))
            throw Object.assign(new Error(`Duplicate asset name: ${params.name}`), { status: 422 })
          item.name = params.name
          maybeFailAfter('updateReleaseAsset', params)
          return { data: { ...item } }
        },
        deleteReleaseAsset: async (params) => {
          calls.push(['deleteReleaseAsset', params.asset_id])
          maybeFailBefore('deleteReleaseAsset', params)
          assets.delete(params.asset_id)
          maybeFailAfter('deleteReleaseAsset', params)
        },
        updateRelease: async (params) => {
          calls.push(['updateRelease', params.release_id, params.prerelease, params.draft, params.make_latest, params.name])
          maybeFailBefore('updateRelease', params)
          release = {
            ...release,
            tag_name: params.tag_name,
            target_commitish: params.target_commitish,
            name: params.name,
            body: params.body,
            prerelease: params.prerelease,
            draft: params.draft,
            html_url: `${REPO_URL}/releases/tag/${params.tag_name}`,
          }
          maybeFailAfter('updateRelease', params)
          return { data: { ...release } }
        },
      },
      git: {
        getRef: async ({ ref }) => {
          calls.push(['getRef', ref])
          maybeFailBefore('getRef', { ref })
          if (ref === `tags/${PREVIEW_TAG}` && tagSha)
            return { data: { object: { type: 'commit', sha: tagSha } } }
          throw Object.assign(new Error('Not Found'), { status: 404 })
        },
        updateRef: async (params) => {
          calls.push(['updateRef', params.ref, params.sha, params.force])
          maybeFailBefore('updateRef', params)
          if (!tagSha)
            throw Object.assign(new Error('Reference does not exist'), { status: 422 })
          tagSha = params.sha
          maybeFailAfter('updateRef', params)
        },
        createRef: async (params) => {
          calls.push(['createRef', params.ref, params.sha])
          maybeFailBefore('createRef', params)
          if (tagSha)
            throw Object.assign(new Error('Reference already exists'), { status: 422 })
          tagSha = params.sha
          maybeFailAfter('createRef', params)
        },
        deleteRef: async (params) => {
          calls.push(['deleteRef', params.ref])
          maybeFailBefore('deleteRef', params)
          tagSha = null
          maybeFailAfter('deleteRef', params)
        },
      },
    },
  }

  return {
    github,
    calls,
    setTagSha: (sha) => {
      tagSha = sha
    },
    state: () => ({
      tagSha,
      release: release ? { ...release } : null,
      assets: [...assets.values()].map(({ id, name, content }) => {
        let version = null
        try {
          version = parsePreviewUserscriptHeader(content, name).version
        }
        catch {}
        return { id, name, version }
      }),
    }),
  }
}

test('compareSemver compares canary, PR, and stable versions accurately', () => {
  assert.ok(compareSemver('2.3.1', '2.3.2-canary.9') < 0)
  assert.ok(compareSemver('2.3.2-canary.9', '2.3.2-canary.10') < 0)
  assert.ok(compareSemver('2.3.2-canary.10', '2.3.2-pr.1.1') < 0)
  assert.ok(compareSemver('2.3.2-canary.10', '2.3.2') < 0)
  assert.ok(compareSemver('2.3.2-canary.99', '2.3.3-canary.1') < 0)
  assert.equal(compareSemver('2.3.2-canary.12', '2.3.2-canary.12'), 0)
})

test('shouldPublishFromCiJobs only returns true when Build succeeded', () => {
  assert.equal(shouldPublishFromCiJobs([
    { name: 'Changes', conclusion: 'success' },
    { name: 'Lint', conclusion: 'success' },
    { name: 'Build', conclusion: 'skipped' },
    { name: 'Storybook Tests', conclusion: 'success' },
  ]), false)
  assert.equal(shouldPublishFromCiJobs([
    { name: 'Changes', conclusion: 'success' },
    { name: 'Lint', conclusion: 'success' },
    { name: 'Type Check', conclusion: 'success' },
    { name: 'Build', conclusion: 'success' },
    { name: 'Test (packages)', conclusion: 'success' },
    { name: 'Test (monkey · 1/4)', conclusion: 'success' },
    { name: 'Video Beauty Regression', conclusion: 'success' },
    { name: 'Verify CDN', conclusion: 'success' },
    { name: 'Storybook Tests (ui)', conclusion: 'success' },
    { name: 'Storybook Tests', conclusion: 'success' },
  ]), true)
})

test('preview-release.yml listens to Postmerge CI and matches its Build job name', () => {
  const workflowsDir = new URL('../workflows/', import.meta.url)
  const previewWorkflow = readFileSync(new URL('preview-release.yml', workflowsDir), 'utf8')
  const postmergeWorkflow = readFileSync(new URL('postmerge-ci.yml', workflowsDir), 'utf8')

  assert.match(postmergeWorkflow, /^name:\s*Postmerge CI\r?$/m)
  assert.match(postmergeWorkflow, /^\s+build:\r?\n\s+name:\s*Build\r?$/m)
  assert.match(previewWorkflow, /workflows:\s*\[Postmerge CI\]/)
})

test('parsePreviewUserscriptHeader & validatePreviewArtifacts enforce preview metadata contract', () => {
  const userScript = `${buildSampleHeader()}\nconsole.log("ok")\n`
  const metaScript = `${buildSampleHeader()}\n`

  assert.deepEqual(validatePreviewArtifacts({ userScript, metaScript }), {
    version: '2.3.2-canary.12',
    downloadURL: `${REPO_URL}/releases/download/preview/115master.user.js`,
    updateURL: `${REPO_URL}/releases/download/preview/115master.meta.js`,
  })

  assert.throws(
    () => parsePreviewUserscriptHeader(buildSampleHeader({ version: '2.3.1' }), USERSCRIPT_FILENAME),
    /does not match <next>-canary\.<run_number>/,
  )
  assert.throws(
    () => validatePreviewArtifacts({
      userScript: buildSampleHeader({ version: '2.3.2-canary.12' }),
      metaScript: buildSampleHeader({ version: '2.3.2-canary.13' }),
    }),
    /Artifact version mismatch/,
  )
})

test('collectChangesSinceStable and formatPreviewReleaseBody produce structured Chinese notes', () => {
  const runGit = (args) => {
    if (args[0] === 'tag')
      return ['v2.3.2-beta.1', 'cdn-v2.3.1', 'v2.3.1', 'v2.3.0'].join('\n')
    return [
      `${'a'.repeat(40)}\u001Ffeat: 新增预览版构建`,
      `${'b'.repeat(40)}\u001Ffix: 修复滚动发布兼容性`,
    ].join('\n')
  }

  const result = collectChangesSinceStable({ commitSha: COMMIT_SHA, runGit, maxCommits: 1 })
  assert.equal(result.previousStableTag, 'v2.3.1')
  assert.equal(result.totalCommitCount, 2)
  assert.equal(formatPreviewReleaseTitle('2.3.2-canary.12'), '预览版 v2.3.2-canary.12')

  const body = formatPreviewReleaseBody({
    version: '2.3.2-canary.12',
    commitSha: COMMIT_SHA,
    repoUrl: REPO_URL,
    previousStableTag: result.previousStableTag,
    commits: result.commits,
    totalCommitCount: result.totalCommitCount,
    runUrl: `${REPO_URL}/actions/runs/999`,
  })

  assert.ok(body.includes(`${REPO_URL}/releases/download/preview/115master-magnet.user.js`))
  assert.ok(body.includes(`${REPO_URL}/releases/latest/download/115master-magnet.user.js`))
  assert.match(body, /^当前预览版本为 `v2\.3\.2-canary\.12`/)
  assert.match(body, /https:\/\/github\.com\/cbingb666\/115master\/releases\/download\/preview\/115master\.user\.js/)
  assert.match(body, /https:\/\/github\.com\/cbingb666\/115master\/releases\/latest\/download\/115master\.user\.js/)
})

test('evaluatePreviewGate enforces case-sensitive main ref/branch and verifies main ancestry', async () => {
  const core = { info: () => {} }
  const repo = { owner: 'cbingb666', repo: '115master' }
  const mock = createStatefulGithubMock({
    compareResponses: { [`${COMMIT_SHA}...main`]: 'identical' },
  })

  for (const badRef of ['refs/heads/Main', 'refs/heads/MAIN', 'refs/heads/feat/other', 'refs/tags/v2.3.1']) {
    await assert.rejects(
      () => evaluatePreviewGate({
        github: mock.github,
        context: { eventName: 'workflow_dispatch', ref: badRef, sha: COMMIT_SHA, repo },
        core,
      }),
      /can only be manually dispatched from refs\/heads\/main/,
      `should reject ${badRef}`,
    )
  }

  const accepted = await evaluatePreviewGate({
    github: mock.github,
    context: { eventName: 'workflow_dispatch', ref: MAIN_REF, sha: COMMIT_SHA, repo },
    core,
  })
  assert.deepEqual(accepted, { shouldPublish: true, targetSha: COMMIT_SHA })

  const wrongCaseBranch = await evaluatePreviewGate({
    github: mock.github,
    context: {
      eventName: 'workflow_run',
      repo,
      payload: {
        workflow_run: {
          id: 42,
          event: 'push',
          head_branch: 'Main',
          conclusion: 'success',
          head_sha: COMMIT_SHA,
        },
      },
    },
    core,
  })
  assert.deepEqual(wrongCaseBranch, { shouldPublish: false, targetSha: '' })
})

test('verifyPreviewCommitAncestry rejects tag-404 contradiction with existing published release', async () => {
  const repo = { owner: 'cbingb666', repo: '115master' }
  const contradiction = createStatefulGithubMock({
    initialTagSha: null,
    initialRelease: { id: 101, tag_name: PREVIEW_TAG, name: '预览版 v2.3.2-canary.13', body: '', draft: false },
    compareResponses: { [`${COMMIT_SHA}...main`]: 'identical' },
  })

  await assert.rejects(
    () => verifyPreviewCommitAncestry({
      github: contradiction.github,
      repo,
      targetSha: COMMIT_SHA,
      eventName: 'workflow_dispatch',
    }),
    /Inconsistent remote state: published "preview" release/,
  )
})

test('extractVersionFromReleaseMetadata and readPublishedPreviewVersion parse v-prefixed trusted fields, ignore commit subjects, and tolerate broken meta.js', async () => {
  const repo = { owner: 'cbingb666', repo: '115master' }
  const bodyWithFakeCommitVersion = [
    '当前预览版本为 `v2.3.2-canary.13`，对应提交 [`2a0c95e`](https://github.com/cbingb666/115master/commit/2a0c95e)。',
    '',
    '## 自 v2.3.1 以来的改动',
    '',
    '- fix: handle 9.9.9-canary.99 edge case (`abcdef1`)',
  ].join('\n')

  assert.deepEqual(
    extractVersionFromReleaseMetadata({ name: '预览版 v2.3.2-canary.12', body: bodyWithFakeCommitVersion }),
    ['2.3.2-canary.12', '2.3.2-canary.13'],
  )

  const warnings = []
  const brokenMetaMock = createStatefulGithubMock({
    initialTagSha: OLD_SHA,
    initialRelease: { id: 101, tag_name: PREVIEW_TAG, name: '预览版 v2.3.2-canary.12', body: bodyWithFakeCommitVersion, draft: false },
    initialAssets: [
      { id: 201, name: META_FILENAME, content: Buffer.from('corrupted meta without header') },
    ],
  })

  const liveVersion = await readPublishedPreviewVersion({
    github: brokenMetaMock.github,
    repo,
    release: brokenMetaMock.state().release,
    assets: [{ id: 201, name: META_FILENAME }],
    core: { warning: msg => warnings.push(msg) },
  })
  assert.equal(liveVersion, '2.3.2-canary.13')
  assert.equal(warnings.length, 1)

  const unparseableMock = createStatefulGithubMock({
    initialTagSha: OLD_SHA,
    initialRelease: { id: 101, tag_name: PREVIEW_TAG, name: 'Preview', body: 'No structured header here\n- 9.9.9-canary.99', draft: false },
    initialAssets: [
      { id: 201, name: META_FILENAME, content: Buffer.from('corrupted') },
    ],
  })
  await assert.rejects(
    () => readPublishedPreviewVersion({
      github: unparseableMock.github,
      repo,
      release: unparseableMock.state().release,
      assets: [{ id: 201, name: META_FILENAME }],
      core: { warning: () => {} },
    }),
    /Unable to determine live published version/,
  )
})

test('expected_version repair requires identical commit and live version, and works even when live meta.js is corrupted', async () => {
  const repo = { owner: 'cbingb666', repo: '115master' }
  const dir = mkdtempSync(join(tmpdir(), 'preview-release-repair-'))
  try {
    writeFileSync(join(dir, USERSCRIPT_FILENAME), `${buildSampleHeader({ version: '2.3.2-canary.11', description: '[Preview · 1111111] Repair' })}\nconsole.log("repaired")\n`)
    writeFileSync(join(dir, META_FILENAME), `${buildSampleHeader({ version: '2.3.2-canary.11', description: '[Preview · 1111111] Repair' })}\n`)
    writeHelper(dir)

    const liveRelease = {
      id: 101,
      tag_name: PREVIEW_TAG,
      name: '预览版 v2.3.2-canary.11',
      body: '当前预览版本为 `v2.3.2-canary.11`，对应提交 [`1111111`](https://github.com/cbingb666/115master/commit/1111111)。',
      prerelease: true,
      draft: false,
    }

    const mock = createStatefulGithubMock({
      initialTagSha: OLD_SHA,
      initialRelease: liveRelease,
      initialAssets: [
        { id: 201, name: META_FILENAME, content: Buffer.from('corrupted') },
        { id: 202, name: USERSCRIPT_FILENAME, content: Buffer.from(`${buildSampleHeader({ version: '2.3.2-canary.11' })}\n`) },
      ],
      compareResponses: {
        [`${OLD_SHA}...main`]: 'ahead',
        [`${COMMIT_SHA}...main`]: 'identical',
        [`${OLD_SHA}...${COMMIT_SHA}`]: 'ahead',
      },
    })

    // Rejects mismatched expected_version on same SHA
    await assert.rejects(
      () => preflightPreviewRelease({
        github: mock.github,
        repo,
        targetSha: OLD_SHA,
        eventName: 'workflow_dispatch',
        expectedVersion: '2.3.2-canary.12',
        core: { info: () => {}, warning: () => {} },
      }),
      /does not match live published preview version v2\.3\.2-canary\.11/,
    )

    // Rejects expected_version when target commit differs from live preview tag
    await assert.rejects(
      () => preflightPreviewRelease({
        github: mock.github,
        repo,
        targetSha: COMMIT_SHA,
        eventName: 'workflow_dispatch',
        expectedVersion: '2.3.2-canary.11',
        core: { info: () => {}, warning: () => {} },
      }),
      /requires target commit .* to match live preview tag/,
    )

    const preflight = await preflightPreviewRelease({
      github: mock.github,
      repo,
      targetSha: OLD_SHA,
      eventName: 'workflow_dispatch',
      expectedVersion: '2.3.2-canary.11',
      core: { info: () => {}, warning: () => {} },
    })
    assert.equal(preflight.shouldContinue, true)
    assert.equal(preflight.buildVersion, '2.3.2-canary.11')

    const repaired = await publishPreviewRelease({
      github: mock.github,
      context: {
        eventName: 'workflow_dispatch',
        repo,
        serverUrl: 'https://github.com',
        runId: 901,
      },
      core: { info: () => {}, warning: () => {} },
      commitSha: OLD_SHA,
      expectedVersion: '2.3.2-canary.11',
      distDir: dir,
      nonce: 'repair1',
      runGit: args => (args[0] === 'tag' ? 'v2.3.1\n' : `${OLD_SHA}\u001Ffix: repair\n`),
    })
    assert.equal(repaired.version, '2.3.2-canary.11')
    assert.equal(repaired.cleanupWarning, '')
    assert.deepEqual(mock.state().assets.map(a => [a.name, a.version]), [
      [USERSCRIPT_FILENAME, '2.3.2-canary.11'],
      [META_FILENAME, '2.3.2-canary.11'],
      [HELPER_USER, '2.3.2-canary.11'],
      [HELPER_META, '2.3.2-canary.11'],
    ])
  }
  finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('first-ever release uses createRef only and handles concurrent 422 createRef without force-overwriting', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'preview-release-init-'))
  try {
    writeFileSync(join(dir, USERSCRIPT_FILENAME), `${buildSampleHeader()}\nconsole.log("preview")\n`)
    writeFileSync(join(dir, META_FILENAME), `${buildSampleHeader()}\n`)
    writeHelper(dir)

    const mock = createStatefulGithubMock({
      compareResponses: { [`${COMMIT_SHA}...main`]: 'identical' },
    })

    const result = await publishPreviewRelease({
      github: mock.github,
      context: {
        eventName: 'workflow_run',
        repo: { owner: 'cbingb666', repo: '115master' },
        serverUrl: 'https://github.com',
        runId: 888,
      },
      core: { info: () => {}, warning: () => {} },
      commitSha: COMMIT_SHA,
      distDir: dir,
      runGit: args => (args[0] === 'tag' ? 'v2.3.1\n' : `${COMMIT_SHA}\u001Ffeat: init\n`),
    })

    assert.equal(result.skipped, false)
    assert.equal(mock.calls.some(([op]) => op === 'createRef'), true)
    assert.equal(mock.calls.some(([op]) => op === 'updateRef'), false)

    const raceMock = createStatefulGithubMock({
      compareResponses: {
        [`${COMMIT_SHA}...main`]: 'identical',
      },
      failBefore: (op) => {
        if (op === 'createRef') {
          raceMock.setTagSha(COMMIT_SHA)
          return Object.assign(new Error('Reference already exists'), { status: 422 })
        }
        return null
      },
    })

    await assert.rejects(
      () => publishPreviewRelease({
        github: raceMock.github,
        context: {
          eventName: 'workflow_run',
          repo: { owner: 'cbingb666', repo: '115master' },
          serverUrl: 'https://github.com',
          runId: 889,
        },
        core: { info: () => {}, warning: () => {} },
        commitSha: COMMIT_SHA,
        distDir: dir,
        retryOptions: { attempts: 3, delayMs: 0 },
        runGit: args => (args[0] === 'tag' ? 'v2.3.1\n' : `${COMMIT_SHA}\u001Ffeat: init\n`),
      }),
      /Concurrent creation detected/,
    )
    assert.equal(raceMock.state().tagSha, COMMIT_SHA)
    assert.equal(raceMock.calls.some(([op]) => op === 'deleteRef'), false)
    assert.equal(raceMock.calls.some(([op]) => op === 'updateRef'), false)
  }
  finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('response-lost on initial publish updateRelease with getRelease 502 conservatively preserves tag and release without deleteRef', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'preview-release-init-502-'))
  try {
    writeFileSync(join(dir, USERSCRIPT_FILENAME), `${buildSampleHeader()}\nconsole.log("preview")\n`)
    writeFileSync(join(dir, META_FILENAME), `${buildSampleHeader()}\n`)
    writeHelper(dir)

    const warnings = []
    const mock = createStatefulGithubMock({
      compareResponses: { [`${COMMIT_SHA}...main`]: 'identical' },
      failAfter: op => op === 'updateRelease',
      failBefore: op => op === 'getRelease',
    })

    await assert.rejects(
      () => publishPreviewRelease({
        github: mock.github,
        context: {
          eventName: 'workflow_run',
          repo: { owner: 'cbingb666', repo: '115master' },
          serverUrl: 'https://github.com',
          runId: 890,
        },
        core: { info: () => {}, warning: msg => warnings.push(msg) },
        commitSha: COMMIT_SHA,
        distDir: dir,
        retryOptions: { attempts: 3, delayMs: 0 },
        runGit: args => (args[0] === 'tag' ? 'v2.3.1\n' : `${COMMIT_SHA}\u001Ffeat: init\n`),
      }),
      /preserving tag and release/,
    )

    assert.equal(mock.calls.some(([op]) => op === 'deleteRef'), false)
    assert.equal(mock.calls.some(([op]) => op === 'deleteReleaseAsset'), false)
    assert.equal(mock.state().tagSha, COMMIT_SHA)
    assert.equal(mock.state().release.draft, false)
    assert.deepEqual(mock.state().assets.map(a => [a.name, a.version]), [
      [USERSCRIPT_FILENAME, '2.3.2-canary.12'],
      [META_FILENAME, '2.3.2-canary.12'],
      [HELPER_USER, '2.3.2-canary.12'],
      [HELPER_META, '2.3.2-canary.12'],
    ])
  }
  finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('response-lost on initial publish updateRelease preserves already-public release and never deletes live assets', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'preview-release-init-lost-'))
  try {
    writeFileSync(join(dir, USERSCRIPT_FILENAME), `${buildSampleHeader()}\nconsole.log("preview")\n`)
    writeFileSync(join(dir, META_FILENAME), `${buildSampleHeader()}\n`)
    writeHelper(dir)

    const warnings = []
    const mock = createStatefulGithubMock({
      compareResponses: { [`${COMMIT_SHA}...main`]: 'identical' },
      failAfter: op => op === 'updateRelease',
    })

    const result = await publishPreviewRelease({
      github: mock.github,
      context: {
        eventName: 'workflow_run',
        repo: { owner: 'cbingb666', repo: '115master' },
        serverUrl: 'https://github.com',
        runId: 890,
      },
      core: { info: () => {}, warning: msg => warnings.push(msg) },
      commitSha: COMMIT_SHA,
      distDir: dir,
      runGit: args => (args[0] === 'tag' ? 'v2.3.1\n' : `${COMMIT_SHA}\u001Ffeat: init\n`),
    })

    assert.equal(result.version, '2.3.2-canary.12')
    assert.equal(mock.calls.some(([op]) => op === 'deleteReleaseAsset'), false)
    assert.equal(mock.state().release.draft, false)
    assert.equal(mock.state().tagSha, COMMIT_SHA)
    assert.deepEqual(mock.state().assets.map(a => [a.name, a.version]), [
      [USERSCRIPT_FILENAME, '2.3.2-canary.12'],
      [META_FILENAME, '2.3.2-canary.12'],
      [HELPER_USER, '2.3.2-canary.12'],
      [HELPER_META, '2.3.2-canary.12'],
    ])
    assert.ok(warnings.some(msg => msg.includes('already published remotely')))
  }
  finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('response-lost during every in-place rename, staging upload, or updateRef reconciles from remote state and restores original assets and tag', async () => {
  const scenarios = [
    {
      name: 'response lost after staging .meta.js upload',
      failAfter: (op, params) => op === 'uploadReleaseAsset' && params.name === `${META_FILENAME}.staging-rl`,
    },
    {
      name: 'response lost after rename #1 (old .user.js -> backup)',
      failAfter: (op, params) => op === 'updateReleaseAsset' && params.asset_id === 202 && params.name === `${USERSCRIPT_FILENAME}.backup-rl`,
    },
    {
      name: 'response lost after rename #2 (staged .user.js -> live)',
      failAfter: (op, params) => op === 'updateReleaseAsset' && params.asset_id !== 202 && params.name === USERSCRIPT_FILENAME,
    },
    {
      name: 'response lost after rename #3 (old .meta.js -> backup)',
      failAfter: (op, params) => op === 'updateReleaseAsset' && params.asset_id === 201 && params.name === `${META_FILENAME}.backup-rl`,
    },
    {
      name: 'response lost after rename #4 (staged .meta.js -> live)',
      failAfter: (op, params) => op === 'updateReleaseAsset' && params.asset_id !== 201 && params.name === META_FILENAME,
    },
    {
      name: 'response lost while upgrading a legacy two-file release',
      failAfter: (op, params) => op === 'updateReleaseAsset' && params.name === HELPER_USER,
    },
    {
      name: 'response lost on last helper swap with existing helper assets',
      hasHelper: true,
      failAfter: (op, params) => op === 'updateReleaseAsset' && params.asset_id !== 204 && params.name === HELPER_META,
    },
    {
      name: 'response lost after updateRef (tag moved before updateRelease)',
      failAfter: (op, params) => op === 'updateRef' && params.sha === COMMIT_SHA,
    },
  ]

  for (const scenario of scenarios) {
    const dir = mkdtempSync(join(tmpdir(), 'preview-release-rl-'))
    try {
      writeFileSync(join(dir, USERSCRIPT_FILENAME), `${buildSampleHeader({ version: '2.3.2-canary.14' })}\nconsole.log("v14")\n`)
      writeFileSync(join(dir, META_FILENAME), `${buildSampleHeader({ version: '2.3.2-canary.14' })}\n`)
      writeHelper(dir)

      const mock = createStatefulGithubMock({
        initialTagSha: OLD_SHA,
        initialRelease: {
          id: 101,
          tag_name: PREVIEW_TAG,
          name: '预览版 v2.3.2-canary.13',
          body: '当前预览版本为 `v2.3.2-canary.13`',
          prerelease: true,
          draft: false,
        },
        initialAssets: [
          ...scenario.hasHelper
            ? [HELPER_USER, HELPER_META].map((name, i) => ({
                id: 203 + i,
                name,
                content: Buffer.from(helperHeader(buildSampleHeader({ version: '2.3.2-canary.13' }))),
              }))
            : [],
          { id: 201, name: META_FILENAME, content: Buffer.from(buildSampleHeader({ version: '2.3.2-canary.13' })) },
          { id: 202, name: USERSCRIPT_FILENAME, content: Buffer.from(`${buildSampleHeader({ version: '2.3.2-canary.13' })}\nconsole.log("v13")\n`) },
        ],
        compareResponses: {
          [`${COMMIT_SHA}...main`]: 'identical',
          [`${OLD_SHA}...${COMMIT_SHA}`]: 'ahead',
        },
        failAfter: scenario.failAfter,
      })

      await assert.rejects(
        () => publishPreviewRelease({
          github: mock.github,
          context: {
            eventName: 'workflow_run',
            repo: { owner: 'cbingb666', repo: '115master' },
            serverUrl: 'https://github.com',
            runId: 891,
          },
          core: { info: () => {}, warning: () => {} },
          commitSha: COMMIT_SHA,
          distDir: dir,
          nonce: 'rl',
          retryOptions: { attempts: 3, delayMs: 0 },
          runGit: args => (args[0] === 'tag' ? 'v2.3.1\n' : `${COMMIT_SHA}\u001Ffeat: rl test\n`),
        }),
        /Simulated response-lost timeout/,
        scenario.name,
      )

      const after = mock.state()
      assert.equal(after.tagSha, OLD_SHA, `${scenario.name}: preview tag must be restored`)
      assert.equal(after.release.name, '预览版 v2.3.2-canary.13', `${scenario.name}: release title unchanged`)
      assert.deepEqual(
        after.assets.map(a => [a.name, a.version]).sort(),
        [
          ...scenario.hasHelper ? [[HELPER_META, '2.3.2-canary.13'], [HELPER_USER, '2.3.2-canary.13']] : [],
          [META_FILENAME, '2.3.2-canary.13'],
          [USERSCRIPT_FILENAME, '2.3.2-canary.13'],
        ],
        `${scenario.name}: live assets must be fully restored with no leftover temp files`,
      )
    }
    finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }
})

test('response-lost after final in-place updateRelease treats committed release as live and cleans backups', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'preview-release-commit-lost-'))
  try {
    writeFileSync(join(dir, USERSCRIPT_FILENAME), `${buildSampleHeader({ version: '2.3.2-canary.14' })}\nconsole.log("v14")\n`)
    writeFileSync(join(dir, META_FILENAME), `${buildSampleHeader({ version: '2.3.2-canary.14' })}\n`)
    writeHelper(dir)

    const warnings = []
    const mock = createStatefulGithubMock({
      initialTagSha: OLD_SHA,
      initialRelease: {
        id: 101,
        tag_name: PREVIEW_TAG,
        name: '预览版 v2.3.2-canary.13',
        body: '当前预览版本为 `v2.3.2-canary.13`',
        prerelease: true,
        draft: false,
      },
      initialAssets: [
        { id: 201, name: META_FILENAME, content: Buffer.from(buildSampleHeader({ version: '2.3.2-canary.13' })) },
        { id: 202, name: USERSCRIPT_FILENAME, content: Buffer.from(`${buildSampleHeader({ version: '2.3.2-canary.13' })}\n`) },
      ],
      compareResponses: {
        [`${COMMIT_SHA}...main`]: 'identical',
        [`${OLD_SHA}...${COMMIT_SHA}`]: 'ahead',
      },
      failAfter: op => op === 'updateRelease',
    })

    const result = await publishPreviewRelease({
      github: mock.github,
      context: {
        eventName: 'workflow_run',
        repo: { owner: 'cbingb666', repo: '115master' },
        serverUrl: 'https://github.com',
        runId: 892,
      },
      core: { info: () => {}, warning: msg => warnings.push(msg) },
      commitSha: COMMIT_SHA,
      distDir: dir,
      nonce: 'cl',
      runGit: args => (args[0] === 'tag' ? 'v2.3.1\n' : `${COMMIT_SHA}\u001Ffeat: committed\n`),
    })

    assert.equal(result.version, '2.3.2-canary.14')
    assert.equal(mock.state().tagSha, COMMIT_SHA)
    assert.deepEqual(mock.state().assets.map(a => [a.name, a.version]), [
      [USERSCRIPT_FILENAME, '2.3.2-canary.14'],
      [META_FILENAME, '2.3.2-canary.14'],
      [HELPER_USER, '2.3.2-canary.14'],
      [HELPER_META, '2.3.2-canary.14'],
    ])
    assert.ok(warnings.some(msg => msg.includes('already committed remotely')))
  }
  finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('response-lost after in-place updateRelease with getRef 502 aborts rollback conservatively without splitting title and assets', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'preview-release-ref502-'))
  try {
    writeFileSync(join(dir, USERSCRIPT_FILENAME), `${buildSampleHeader({ version: '2.3.2-canary.14' })}\nconsole.log("v14")\n`)
    writeFileSync(join(dir, META_FILENAME), `${buildSampleHeader({ version: '2.3.2-canary.14' })}\n`)
    writeHelper(dir)

    let getRefCalls = 0
    const mock = createStatefulGithubMock({
      initialTagSha: OLD_SHA,
      initialRelease: {
        id: 101,
        tag_name: PREVIEW_TAG,
        name: '预览版 v2.3.2-canary.13',
        body: '当前预览版本为 `v2.3.2-canary.13`',
        prerelease: true,
        draft: false,
      },
      initialAssets: [
        { id: 201, name: META_FILENAME, content: Buffer.from(buildSampleHeader({ version: '2.3.2-canary.13' })) },
        { id: 202, name: USERSCRIPT_FILENAME, content: Buffer.from(`${buildSampleHeader({ version: '2.3.2-canary.13' })}\n`) },
      ],
      compareResponses: {
        [`${COMMIT_SHA}...main`]: 'identical',
        [`${OLD_SHA}...${COMMIT_SHA}`]: 'ahead',
      },
      failAfter: op => op === 'updateRelease',
      failBefore: (op) => {
        if (op === 'getRef') {
          getRefCalls++
          return getRefCalls > 1
        }
        return false
      },
    })

    await assert.rejects(
      () => publishPreviewRelease({
        github: mock.github,
        context: {
          eventName: 'workflow_run',
          repo: { owner: 'cbingb666', repo: '115master' },
          serverUrl: 'https://github.com',
          runId: 892,
        },
        core: { info: () => {}, warning: () => {} },
        commitSha: COMMIT_SHA,
        distDir: dir,
        nonce: 'ref502',
        retryOptions: { attempts: 3, delayMs: 0 },
        runGit: args => (args[0] === 'tag' ? 'v2.3.1\n' : `${COMMIT_SHA}\u001Ffeat: ref502\n`),
      }),
      /rollback aborted because remote release, assets, or tag state could not be confirmed/,
    )

    const after = mock.state()
    assert.equal(after.tagSha, COMMIT_SHA)
    assert.equal(after.release.name, '预览版 v2.3.2-canary.14')
    assert.equal(after.assets.find(a => a.name === USERSCRIPT_FILENAME)?.version, '2.3.2-canary.14')
    assert.equal(after.assets.find(a => a.name === META_FILENAME)?.version, '2.3.2-canary.14')
    assert.equal(mock.calls.some(([op]) => op === 'deleteReleaseAsset'), false)
  }
  finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('rollback retries single 502 on asset restore to recover consistent dual assets, and preserves recoverable backup/rollback files on persistent failure', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'preview-release-rollback2-'))
  try {
    writeFileSync(join(dir, USERSCRIPT_FILENAME), `${buildSampleHeader({ version: '2.3.2-canary.14' })}\nconsole.log("v14")\n`)
    writeFileSync(join(dir, META_FILENAME), `${buildSampleHeader({ version: '2.3.2-canary.14' })}\n`)
    writeHelper(dir)

    let singleRestoreFailCount = 0
    const transientMock = createStatefulGithubMock({
      initialTagSha: OLD_SHA,
      initialRelease: {
        id: 101,
        tag_name: PREVIEW_TAG,
        name: '预览版 v2.3.2-canary.13',
        body: '当前预览版本为 `v2.3.2-canary.13`',
        prerelease: true,
        draft: false,
      },
      initialAssets: [
        { id: 201, name: META_FILENAME, content: Buffer.from(buildSampleHeader({ version: '2.3.2-canary.13' })) },
        { id: 202, name: USERSCRIPT_FILENAME, content: Buffer.from(`${buildSampleHeader({ version: '2.3.2-canary.13' })}\n`) },
      ],
      compareResponses: {
        [`${COMMIT_SHA}...main`]: 'identical',
        [`${OLD_SHA}...${COMMIT_SHA}`]: 'ahead',
      },
      failBefore: (op, params) => {
        if (op === 'updateRelease')
          return true
        if (op === 'updateReleaseAsset' && params.asset_id === 201 && params.name === META_FILENAME) {
          singleRestoreFailCount++
          return singleRestoreFailCount === 1
        }
        return false
      },
    })

    await assert.rejects(
      () => publishPreviewRelease({
        github: transientMock.github,
        context: {
          eventName: 'workflow_run',
          repo: { owner: 'cbingb666', repo: '115master' },
          serverUrl: 'https://github.com',
          runId: 893,
        },
        core: { info: () => {}, warning: () => {} },
        commitSha: COMMIT_SHA,
        distDir: dir,
        nonce: 'rb1',
        retryOptions: { attempts: 3, delayMs: 0 },
        runGit: args => (args[0] === 'tag' ? 'v2.3.1\n' : `${COMMIT_SHA}\u001Ffeat: retry rollback\n`),
      }),
      /Simulated pre-write 502 on updateRelease/,
    )

    assert.equal(singleRestoreFailCount, 2)
    assert.equal(transientMock.state().tagSha, OLD_SHA)
    assert.deepEqual(
      transientMock.state().assets.map(a => [a.name, a.version]).sort(),
      [
        [META_FILENAME, '2.3.2-canary.13'],
        [USERSCRIPT_FILENAME, '2.3.2-canary.13'],
      ],
    )

    const warnings = []
    const persistentMock = createStatefulGithubMock({
      initialTagSha: OLD_SHA,
      initialRelease: {
        id: 101,
        tag_name: PREVIEW_TAG,
        name: '预览版 v2.3.2-canary.13',
        body: '当前预览版本为 `v2.3.2-canary.13`',
        prerelease: true,
        draft: false,
      },
      initialAssets: [
        { id: 201, name: META_FILENAME, content: Buffer.from(buildSampleHeader({ version: '2.3.2-canary.13' })) },
        { id: 202, name: USERSCRIPT_FILENAME, content: Buffer.from(`${buildSampleHeader({ version: '2.3.2-canary.13' })}\n`) },
      ],
      compareResponses: {
        [`${COMMIT_SHA}...main`]: 'identical',
        [`${OLD_SHA}...${COMMIT_SHA}`]: 'ahead',
      },
      failBefore: (op, params) => {
        if (op === 'updateRelease')
          return true
        if (op === 'updateReleaseAsset' && params.asset_id === 201 && params.name === META_FILENAME)
          return true
        return false
      },
    })

    await assert.rejects(
      () => publishPreviewRelease({
        github: persistentMock.github,
        context: {
          eventName: 'workflow_run',
          repo: { owner: 'cbingb666', repo: '115master' },
          serverUrl: 'https://github.com',
          runId: 894,
        },
        core: { info: () => {}, warning: msg => warnings.push(msg) },
        commitSha: COMMIT_SHA,
        distDir: dir,
        nonce: 'rb2',
        retryOptions: { attempts: 3, delayMs: 0 },
        runGit: args => (args[0] === 'tag' ? 'v2.3.1\n' : `${COMMIT_SHA}\u001Ffeat: persistent rollback\n`),
      }),
      /preserving recoverable backup\/rollback assets/,
    )

    const after = persistentMock.state()
    assert.equal(after.tagSha, OLD_SHA)
    assert.equal(persistentMock.calls.some(([op]) => op === 'deleteReleaseAsset'), false)
    assert.deepEqual(
      after.assets.map(a => [a.name, a.version]).sort(),
      [
        [`${HELPER_META}.rollback-rb2`, '2.3.2-canary.14'],
        [`${HELPER_USER}.rollback-rb2`, '2.3.2-canary.14'],
        [`${META_FILENAME}.backup-rb2`, '2.3.2-canary.13'],
        [`${META_FILENAME}.rollback-rb2`, '2.3.2-canary.14'],
        [USERSCRIPT_FILENAME, '2.3.2-canary.13'],
        [`${USERSCRIPT_FILENAME}.rollback-rb2`, '2.3.2-canary.14'],
      ],
    )
    assert.ok(warnings.some(msg => msg.includes('preserving recoverable backup/rollback assets')))
  }
  finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('assertMonotonicPreviewVersion and assertExpectedRepairEligibility reject invalid repair and downgrade attempts', () => {
  assert.throws(
    () => assertMonotonicPreviewVersion({ targetVersion: '2.3.2-canary.12', publishedVersion: '2.3.2-canary.13', relation: 'identical' }),
    /Refusing to downgrade/,
  )
  assert.throws(
    () => assertMonotonicPreviewVersion({ targetVersion: '2.3.2-canary.13', publishedVersion: '2.3.2-canary.13', relation: 'identical' }),
    /Refusing to overwrite/,
  )
  assert.throws(
    () => assertExpectedRepairEligibility({
      expectedVersion: 'not-a-canary',
      publishedVersion: '2.3.2-canary.13',
      ancestry: { existingRelease: { draft: false }, existingPreviewSha: OLD_SHA, relation: 'identical' },
      targetSha: OLD_SHA,
    }),
    /Invalid expected_version/,
  )
})

test('same-SHA same-version repair restores original fixed assets on 502 or response-lost right after backup rename instead of misjudging as committed', async () => {
  const cases = [
    {
      name: '502 on swap after backing up old user',
      failBefore: (op, params) => op === 'updateReleaseAsset' && params.asset_id !== 202 && params.name === USERSCRIPT_FILENAME,
      failAfter: null,
    },
    {
      name: 'response-lost right after backing up old user',
      failBefore: null,
      failAfter: (op, params) => op === 'updateReleaseAsset' && params.asset_id === 202 && params.name === `${USERSCRIPT_FILENAME}.backup-rep`,
    },
  ]

  for (const scenario of cases) {
    const dir = mkdtempSync(join(tmpdir(), 'preview-release-same-sha-repair-fail-'))
    try {
      writeFileSync(join(dir, USERSCRIPT_FILENAME), `${buildSampleHeader({ version: '2.3.2-canary.11', description: '[Preview · 1111111] Repair' })}\nconsole.log("repaired")\n`)
      writeFileSync(join(dir, META_FILENAME), `${buildSampleHeader({ version: '2.3.2-canary.11', description: '[Preview · 1111111] Repair' })}\n`)
      writeHelper(dir)

      const mock = createStatefulGithubMock({
        initialTagSha: OLD_SHA,
        initialRelease: {
          id: 101,
          tag_name: PREVIEW_TAG,
          name: '预览版 v2.3.2-canary.11',
          body: '当前预览版本为 `v2.3.2-canary.11`',
          prerelease: true,
          draft: false,
        },
        initialAssets: [
          { id: 201, name: META_FILENAME, content: Buffer.from(buildSampleHeader({ version: '2.3.2-canary.11' })) },
          { id: 202, name: USERSCRIPT_FILENAME, content: Buffer.from(`${buildSampleHeader({ version: '2.3.2-canary.11' })}\nconsole.log("orig")\n`) },
        ],
        compareResponses: { [`${OLD_SHA}...main`]: 'identical' },
        failBefore: scenario.failBefore,
        failAfter: scenario.failAfter,
      })

      await assert.rejects(
        () => publishPreviewRelease({
          github: mock.github,
          context: {
            eventName: 'workflow_dispatch',
            repo: { owner: 'cbingb666', repo: '115master' },
            serverUrl: 'https://github.com',
            runId: 905,
          },
          core: { info: () => {}, warning: () => {} },
          commitSha: OLD_SHA,
          expectedVersion: '2.3.2-canary.11',
          distDir: dir,
          nonce: 'rep',
          retryOptions: { attempts: 3, delayMs: 0 },
          runGit: args => (args[0] === 'tag' ? 'v2.3.1\n' : `${OLD_SHA}\u001Ffix: repair\n`),
        }),
        /Simulated/,
        scenario.name,
      )

      const after = mock.state()
      assert.deepEqual(
        after.assets.map(a => [a.id, a.name, a.version]).sort((a, b) => a[0] - b[0]),
        [
          [201, META_FILENAME, '2.3.2-canary.11'],
          [202, USERSCRIPT_FILENAME, '2.3.2-canary.11'],
        ],
        `${scenario.name}: original fixed assets must be restored by ID`,
      )
    }
    finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }
})

test('pre-upload cleanup preserves prior backup and rollback files when existing live assets are split across versions', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'preview-release-split-preclean-'))
  try {
    writeFileSync(join(dir, USERSCRIPT_FILENAME), `${buildSampleHeader({ version: '2.3.2-canary.15' })}\nconsole.log("v15")\n`)
    writeFileSync(join(dir, META_FILENAME), `${buildSampleHeader({ version: '2.3.2-canary.15' })}\n`)
    writeHelper(dir)

    const mock = createStatefulGithubMock({
      initialTagSha: OLD_SHA,
      initialRelease: {
        id: 101,
        tag_name: PREVIEW_TAG,
        name: '预览版 v2.3.2-canary.13',
        body: '当前预览版本为 `v2.3.2-canary.13`',
        prerelease: true,
        draft: false,
      },
      initialAssets: [
        { id: 201, name: META_FILENAME, content: Buffer.from(buildSampleHeader({ version: '2.3.2-canary.13' })) },
        { id: 202, name: USERSCRIPT_FILENAME, content: Buffer.from(`${buildSampleHeader({ version: '2.3.2-canary.14' })}\n`) },
        { id: 203, name: `${USERSCRIPT_FILENAME}.backup-prev`, content: Buffer.from(`${buildSampleHeader({ version: '2.3.2-canary.13' })}\n`) },
        { id: 204, name: `${META_FILENAME}.rollback-prev`, content: Buffer.from(buildSampleHeader({ version: '2.3.2-canary.14' })) },
      ],
      compareResponses: {
        [`${COMMIT_SHA}...main`]: 'identical',
        [`${OLD_SHA}...${COMMIT_SHA}`]: 'ahead',
      },
      failBefore: op => op === 'uploadReleaseAsset',
    })

    await assert.rejects(
      () => publishPreviewRelease({
        github: mock.github,
        context: {
          eventName: 'workflow_run',
          repo: { owner: 'cbingb666', repo: '115master' },
          serverUrl: 'https://github.com',
          runId: 906,
        },
        core: { info: () => {}, warning: () => {} },
        commitSha: COMMIT_SHA,
        distDir: dir,
        nonce: 'next',
        retryOptions: { attempts: 3, delayMs: 0 },
        runGit: args => (args[0] === 'tag' ? 'v2.3.1\n' : `${COMMIT_SHA}\u001Ffeat: v15\n`),
      }),
      /Simulated pre-write 502 on uploadReleaseAsset/,
    )

    assert.equal(mock.calls.some(([op]) => op === 'deleteReleaseAsset'), false)
    assert.deepEqual(
      mock.state().assets.map(a => a.name).sort(),
      [
        META_FILENAME,
        `${META_FILENAME}.rollback-prev`,
        USERSCRIPT_FILENAME,
        `${USERSCRIPT_FILENAME}.backup-prev`,
      ],
    )
  }
  finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('normal success and committed response-lost cleanup preserve backups if live meta has equal byte length but mismatched version', async () => {
  for (const mode of ['normal', 'response-lost']) {
    const dir = mkdtempSync(join(tmpdir(), `preview-release-mismatch-${mode}-`))
    try {
      const userV14 = `${buildSampleHeader({ version: '2.3.2-canary.14' })}\nconsole.log("v14")\n`
      const metaV14 = `${buildSampleHeader({ version: '2.3.2-canary.14' })}\n`
      const metaV13SameLength = `${buildSampleHeader({ version: '2.3.2-canary.13' })}\n`
      assert.equal(Buffer.byteLength(metaV14), Buffer.byteLength(metaV13SameLength))

      writeFileSync(join(dir, USERSCRIPT_FILENAME), userV14)
      writeFileSync(join(dir, META_FILENAME), metaV14)
      writeHelper(dir)

      const mock = createStatefulGithubMock({
        initialTagSha: OLD_SHA,
        initialRelease: {
          id: 101,
          tag_name: PREVIEW_TAG,
          name: '预览版 v2.3.2-canary.13',
          body: '当前预览版本为 `v2.3.2-canary.13`',
          prerelease: true,
          draft: false,
        },
        initialAssets: [
          { id: 201, name: META_FILENAME, content: Buffer.from(metaV13SameLength) },
          { id: 202, name: USERSCRIPT_FILENAME, content: Buffer.from(`${buildSampleHeader({ version: '2.3.2-canary.13' })}\n`) },
        ],
        compareResponses: {
          [`${COMMIT_SHA}...main`]: 'identical',
          [`${OLD_SHA}...${COMMIT_SHA}`]: 'ahead',
        },
        failAfter: mode === 'response-lost' ? op => op === 'updateRelease' : null,
      })

      const origGetAsset = mock.github.rest.repos.getReleaseAsset
      mock.github.rest.repos.getReleaseAsset = async (params) => {
        if (params.asset_id !== 201 && params.asset_id !== 202) {
          const list = await mock.github.paginate(mock.github.rest.repos.listReleaseAssets, { release_id: 101 })
          const target = list.find(a => a.id === params.asset_id)
          if (target?.name === META_FILENAME)
            return { data: Buffer.from(metaV13SameLength) }
        }
        return origGetAsset(params)
      }

      const run = () => publishPreviewRelease({
        github: mock.github,
        context: {
          eventName: 'workflow_run',
          repo: { owner: 'cbingb666', repo: '115master' },
          serverUrl: 'https://github.com',
          runId: 907,
        },
        core: { info: () => {}, warning: () => {} },
        commitSha: COMMIT_SHA,
        distDir: dir,
        nonce: 'mm',
        retryOptions: { attempts: 3, delayMs: 0 },
        runGit: args => (args[0] === 'tag' ? 'v2.3.1\n' : `${COMMIT_SHA}\u001Ffeat: v14\n`),
      })

      if (mode === 'normal') {
        const result = await run()
        assert.match(result.cleanupWarning, /preserving recoverable backup\/rollback assets/)
      }
      else {
        await assert.rejects(run, /commit verification failed.*fixed asset version mismatch/)
      }

      assert.equal(mock.calls.some(([op]) => op === 'deleteReleaseAsset'), false, `${mode}: backups must not be deleted`)
      assert.ok(mock.state().assets.some(a => a.id === 201 && a.name === `${META_FILENAME}.backup-mm`))
      assert.ok(mock.state().assets.some(a => a.id === 202 && a.name === `${USERSCRIPT_FILENAME}.backup-mm`))
    }
    finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }
})

test('deleteRef response-lost checks getRef before retrying and aborts without a second deleteRef if another actor recreated the tag', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'preview-release-deleteref-guard-'))
  const OTHER_SHA = '3333333333333333333333333333333333333333'
  try {
    writeFileSync(join(dir, USERSCRIPT_FILENAME), `${buildSampleHeader()}\nconsole.log("preview")\n`)
    writeFileSync(join(dir, META_FILENAME), `${buildSampleHeader()}\n`)
    writeHelper(dir)

    const mock = createStatefulGithubMock({
      compareResponses: { [`${COMMIT_SHA}...main`]: 'identical' },
      failBefore: op => op === 'createRelease',
      failAfter: (op) => {
        if (op === 'deleteRef') {
          mock.setTagSha(OTHER_SHA)
          return true
        }
        return false
      },
    })

    await assert.rejects(
      () => publishPreviewRelease({
        github: mock.github,
        context: {
          eventName: 'workflow_run',
          repo: { owner: 'cbingb666', repo: '115master' },
          serverUrl: 'https://github.com',
          runId: 908,
        },
        core: { info: () => {}, warning: () => {} },
        commitSha: COMMIT_SHA,
        distDir: dir,
        retryOptions: { attempts: 3, delayMs: 0 },
        runGit: args => (args[0] === 'tag' ? 'v2.3.1\n' : `${COMMIT_SHA}\u001Ffeat: init\n`),
      }),
      /Aborted preview tag deletion retry: tag now points to 3333333333333333333333333333333333333333/,
    )

    assert.equal(mock.calls.filter(([op]) => op === 'deleteRef').length, 1)
    assert.equal(mock.state().tagSha, OTHER_SHA)
  }
  finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
