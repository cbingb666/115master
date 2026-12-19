import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
// eslint-disable-next-line test/no-import-node-test -- Keep workflow tests runnable with Node alone.
import test from 'node:test'
import {
  assertMonotonicPreviewVersion,
  collectChangesSinceStable,
  compareSemver,
  evaluatePreviewGate,
  formatPreviewReleaseBody,
  formatPreviewReleaseTitle,
  MAIN_REF,
  META_FILENAME,
  parsePreviewUserscriptHeader,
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

function createStatefulGithubMock({
  initialTagSha = null,
  initialRelease = null,
  initialAssets = [],
  compareResponses = {},
  failOn,
} = {}) {
  let tagSha = initialTagSha
  let nextReleaseId = 100
  let nextAssetId = 300
  let release = initialRelease ? { ...initialRelease } : null
  const assets = new Map(initialAssets.map(a => [a.id, { ...a }]))
  const calls = []

  const maybeFail = (op, detail) => {
    if (failOn?.(op, detail)) {
      const err = new Error(`Simulated 502 on ${op}`)
      err.status = 502
      throw err
    }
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
        getReleaseByTag: async ({ tag }) => {
          if (release && !release.draft && release.tag_name === tag)
            return { data: { ...release } }
          const err = new Error('Not Found')
          err.status = 404
          throw err
        },
        listReleases: async () => [],
        createRelease: async (params) => {
          maybeFail('createRelease', params)
          calls.push(['createRelease', params.tag_name, params.prerelease, params.draft, params.make_latest])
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
          return { data: { ...release } }
        },
        listReleaseAssets: async () => [],
        getReleaseAsset: async ({ asset_id }) => {
          const item = assets.get(asset_id)
          if (!item) {
            const err = new Error('Not Found')
            err.status = 404
            throw err
          }
          return { data: item.content }
        },
        uploadReleaseAsset: async (params) => {
          calls.push(['uploadReleaseAsset', params.release_id, params.name])
          maybeFail('uploadReleaseAsset', params)
          if ([...assets.values()].some(a => a.name === params.name)) {
            const err = new Error(`Asset already exists: ${params.name}`)
            err.status = 422
            throw err
          }
          const id = ++nextAssetId
          const content = Buffer.isBuffer(params.data) ? params.data : Buffer.from(params.data)
          const created = { id, name: params.name, size: content.byteLength, state: 'uploaded', content }
          assets.set(id, created)
          return { data: { ...created } }
        },
        updateReleaseAsset: async (params) => {
          calls.push(['updateReleaseAsset', params.asset_id, params.name])
          maybeFail('updateReleaseAsset', params)
          const item = assets.get(params.asset_id)
          if (!item) {
            const err = new Error('Not Found')
            err.status = 404
            throw err
          }
          if ([...assets.values()].some(a => a.id !== params.asset_id && a.name === params.name)) {
            const err = new Error(`Duplicate asset name: ${params.name}`)
            err.status = 422
            throw err
          }
          item.name = params.name
          return { data: { ...item } }
        },
        deleteReleaseAsset: async (params) => {
          calls.push(['deleteReleaseAsset', params.asset_id])
          maybeFail('deleteReleaseAsset', params)
          assets.delete(params.asset_id)
        },
        updateRelease: async (params) => {
          calls.push(['updateRelease', params.release_id, params.prerelease, params.draft, params.make_latest, params.name])
          maybeFail('updateRelease', params)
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
          return { data: { ...release } }
        },
      },
      git: {
        getRef: async ({ ref }) => {
          if (ref === `tags/${PREVIEW_TAG}` && tagSha)
            return { data: { object: { type: 'commit', sha: tagSha } } }
          const err = new Error('Not Found')
          err.status = 404
          throw err
        },
        updateRef: async (params) => {
          calls.push(['updateRef', params.ref, params.sha, params.force])
          maybeFail('updateRef', params)
          if (!tagSha) {
            const err = new Error('Reference does not exist')
            err.status = 422
            throw err
          }
          tagSha = params.sha
        },
        createRef: async (params) => {
          calls.push(['createRef', params.ref, params.sha])
          maybeFail('createRef', params)
          tagSha = params.sha
        },
      },
    },
  }

  return {
    github,
    calls,
    state: () => ({
      tagSha,
      release: release ? { ...release } : null,
      assets: [...assets.values()].map(({ id, name, content }) => ({
        id,
        name,
        version: parsePreviewUserscriptHeader(content, name).version,
      })),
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
  ]), false)

  assert.equal(shouldPublishFromCiJobs([
    { name: 'Changes', conclusion: 'success' },
    { name: 'Lint', conclusion: 'success' },
    { name: 'Build', conclusion: 'success' },
  ]), true)

  assert.equal(shouldPublishFromCiJobs([
    { name: 'Build', conclusion: 'failure' },
  ]), false)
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
    () => parsePreviewUserscriptHeader(buildSampleHeader({ downloadURL: `${REPO_URL}/releases/latest/download/115master.user.js` }), USERSCRIPT_FILENAME),
    /unexpected @downloadURL/,
  )
  assert.throws(
    () => validatePreviewArtifacts({
      userScript: buildSampleHeader({ version: '2.3.2-canary.12' }),
      metaScript: buildSampleHeader({ version: '2.3.2-canary.13' }),
    }),
    /Artifact version mismatch/,
  )
})

test('collectChangesSinceStable finds latest strict stable tag and caps commit list', () => {
  const runGit = (args) => {
    if (args[0] === 'tag')
      return ['v2.3.2-beta.1', 'cdn-v2.3.1', 'v2.3.1', 'v2.3.0'].join('\n')
    if (args[0] === 'log') {
      assert.equal(args[3], `v2.3.1..${COMMIT_SHA}`)
      return [
        `${'a'.repeat(40)}\u001Ffeat: 新增预览版构建`,
        `${'b'.repeat(40)}\u001Ffix: 修复滚动发布兼容性`,
        `${'c'.repeat(40)}\u001Fdocs: 更新说明`,
      ].join('\n')
    }
    throw new Error(`Unexpected git args: ${args.join(' ')}`)
  }

  const result = collectChangesSinceStable({ commitSha: COMMIT_SHA, runGit, maxCommits: 2 })
  assert.equal(result.previousStableTag, 'v2.3.1')
  assert.equal(result.totalCommitCount, 3)
  assert.deepEqual(result.commits, [
    { sha: 'a'.repeat(40), sha7: 'aaaaaaa', subject: 'feat: 新增预览版构建' },
    { sha: 'b'.repeat(40), sha7: 'bbbbbbb', subject: 'fix: 修复滚动发布兼容性' },
  ])
})

test('formatPreviewReleaseTitle and formatPreviewReleaseBody include version, changes, install and rollback links', () => {
  assert.equal(formatPreviewReleaseTitle('2.3.2-canary.12'), '预览版 v2.3.2-canary.12')

  const body = formatPreviewReleaseBody({
    version: '2.3.2-canary.12',
    commitSha: COMMIT_SHA,
    repoUrl: REPO_URL,
    previousStableTag: 'v2.3.1',
    commits: [
      { sha: 'a'.repeat(40), sha7: 'aaaaaaa', subject: 'feat: 新增预览版自动发布' },
    ],
    totalCommitCount: 3,
    runUrl: `${REPO_URL}/actions/runs/999`,
  })

  assert.match(body, /`v2\.3\.2-canary\.12`/)
  assert.match(body, /\[`2a0c95e`\]\(https:\/\/github\.com\/cbingb666\/115master\/commit\/2a0c95ed/)
  assert.match(body, /## 自 v2\.3\.1 以来的改动/)
  assert.match(body, /其余 2 条提交请查看完整对比/)
  assert.match(body, /https:\/\/github\.com\/cbingb666\/115master\/releases\/download\/preview\/115master\.user\.js/)
  assert.match(body, /https:\/\/github\.com\/cbingb666\/115master\/releases\/latest\/download\/115master\.user\.js/)
  assert.match(body, /设置 → 关于/)
})

test('evaluatePreviewGate rejects manual dispatch off main and skips docs-only CI runs', async () => {
  const core = { info: () => {} }
  const repo = { owner: 'cbingb666', repo: '115master' }

  await assert.rejects(
    () => evaluatePreviewGate({
      github: {},
      context: { eventName: 'workflow_dispatch', ref: 'refs/heads/feat/other', sha: COMMIT_SHA, repo },
      core,
    }),
    /can only be manually dispatched from refs\/heads\/main/,
  )

  await assert.rejects(
    () => evaluatePreviewGate({
      github: {},
      context: { eventName: 'workflow_dispatch', ref: 'refs/tags/v2.3.1', sha: COMMIT_SHA, repo },
      core,
    }),
    /can only be manually dispatched from refs\/heads\/main/,
  )

  const accepted = await evaluatePreviewGate({
    github: {},
    context: { eventName: 'workflow_dispatch', ref: MAIN_REF, sha: COMMIT_SHA, repo },
    core,
  })
  assert.deepEqual(accepted, { shouldPublish: true, targetSha: COMMIT_SHA })

  const docsOnly = await evaluatePreviewGate({
    github: {
      paginate: async () => [
        { name: 'Changes', conclusion: 'success' },
        { name: 'Lint', conclusion: 'success' },
        { name: 'Build', conclusion: 'skipped' },
      ],
      rest: { actions: { listJobsForWorkflowRun: () => {} } },
    },
    context: {
      eventName: 'workflow_run',
      repo,
      payload: {
        workflow_run: {
          id: 42,
          event: 'push',
          head_branch: 'main',
          conclusion: 'success',
          head_sha: COMMIT_SHA,
        },
      },
    },
    core,
  })
  assert.deepEqual(docsOnly, { shouldPublish: false, targetSha: '' })
})

test('verifyPreviewCommitAncestry enforces main membership, prevents rollback, and fails closed on API error', async () => {
  const repo = { owner: 'cbingb666', repo: '115master' }

  const offMain = createStatefulGithubMock({
    compareResponses: { [`${COMMIT_SHA}...main`]: 'diverged' },
  })
  await assert.rejects(
    () => verifyPreviewCommitAncestry({ github: offMain.github, repo, targetSha: COMMIT_SHA, eventName: 'workflow_dispatch' }),
    /not an ancestor of main/,
  )

  const apiFail = createStatefulGithubMock({
    compareResponses: { [`${COMMIT_SHA}...main`]: new Error('GitHub 502') },
  })
  await assert.rejects(
    () => verifyPreviewCommitAncestry({ github: apiFail.github, repo, targetSha: COMMIT_SHA, eventName: 'workflow_run' }),
    /GitHub 502/,
  )

  const behindMock = createStatefulGithubMock({
    initialTagSha: COMMIT_SHA,
    compareResponses: {
      [`${OLD_SHA}...main`]: 'ahead',
      [`${COMMIT_SHA}...${OLD_SHA}`]: 'behind',
    },
  })
  await assert.rejects(
    () => verifyPreviewCommitAncestry({ github: behindMock.github, repo, targetSha: OLD_SHA, eventName: 'workflow_dispatch' }),
    /Refusing to roll preview back/,
  )
  const autoSkipped = await verifyPreviewCommitAncestry({
    github: behindMock.github,
    repo,
    targetSha: OLD_SHA,
    eventName: 'workflow_run',
    core: { info: () => {} },
  })
  assert.equal(autoSkipped.eligible, false)
  assert.equal(autoSkipped.reason, 'behind_preview')
})

test('readPublishedPreviewVersion and assertMonotonicPreviewVersion block downgrades and unrequested overwrites', async () => {
  const repo = { owner: 'cbingb666', repo: '115master' }
  const mock = createStatefulGithubMock({
    initialTagSha: OLD_SHA,
    initialRelease: { id: 101, tag_name: PREVIEW_TAG, name: '预览版 v2.3.2-canary.12', body: '', draft: false },
    initialAssets: [
      { id: 201, name: META_FILENAME, content: Buffer.from(buildSampleHeader({ version: '2.3.2-canary.13' })) },
    ],
  })

  const liveVersion = await readPublishedPreviewVersion({
    github: mock.github,
    repo,
    release: mock.state().release,
    assets: [{ id: 201, name: META_FILENAME }],
  })
  assert.equal(liveVersion, '2.3.2-canary.13')

  assert.throws(
    () => assertMonotonicPreviewVersion({ targetVersion: '2.3.2-canary.12', publishedVersion: '2.3.2-canary.13' }),
    /Refusing to downgrade/,
  )
  assert.throws(
    () => assertMonotonicPreviewVersion({ targetVersion: '2.3.2-canary.13', publishedVersion: '2.3.2-canary.13' }),
    /Refusing to overwrite/,
  )
  assert.doesNotThrow(
    () => assertMonotonicPreviewVersion({
      targetVersion: '2.3.2-canary.13',
      publishedVersion: '2.3.2-canary.13',
      expectedVersion: '2.3.2-canary.13',
    }),
  )
  assert.doesNotThrow(
    () => assertMonotonicPreviewVersion({ targetVersion: '2.3.2-canary.14', publishedVersion: '2.3.2-canary.13' }),
  )
})

test('publishPreviewRelease creates draft on first run, uploads .user.js before .meta.js, then publishes prerelease', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'preview-release-init-'))
  try {
    writeFileSync(join(dir, USERSCRIPT_FILENAME), `${buildSampleHeader()}\nconsole.log("preview")\n`)
    writeFileSync(join(dir, META_FILENAME), `${buildSampleHeader()}\n`)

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
      runGit: args => (args[0] === 'tag' ? 'v2.3.1\n' : `${COMMIT_SHA}\u001Ffeat: init preview\n`),
    })

    assert.equal(result.skipped, false)
    assert.equal(result.version, '2.3.2-canary.12')
    assert.equal(result.releaseUrl, `${REPO_URL}/releases/tag/preview`)
    assert.equal(mock.state().tagSha, COMMIT_SHA)
    assert.equal(mock.state().release.draft, false)
    assert.equal(mock.state().release.prerelease, true)
    assert.deepEqual(mock.state().assets.map(a => [a.name, a.version]), [
      [USERSCRIPT_FILENAME, '2.3.2-canary.12'],
      [META_FILENAME, '2.3.2-canary.12'],
    ])
  }
  finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('publishPreviewRelease stages new assets, swaps .user.js before .meta.js, updates tag/release, then cleans backups', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'preview-release-inplace-'))
  try {
    writeFileSync(join(dir, USERSCRIPT_FILENAME), `${buildSampleHeader({ version: '2.3.2-canary.14' })}\nconsole.log("v14")\n`)
    writeFileSync(join(dir, META_FILENAME), `${buildSampleHeader({ version: '2.3.2-canary.14' })}\n`)

    const mock = createStatefulGithubMock({
      initialTagSha: OLD_SHA,
      initialRelease: { id: 101, tag_name: PREVIEW_TAG, name: '预览版 v2.3.2-canary.13', body: '', prerelease: true, draft: false },
      initialAssets: [
        { id: 201, name: META_FILENAME, content: Buffer.from(buildSampleHeader({ version: '2.3.2-canary.13' })) },
        { id: 202, name: USERSCRIPT_FILENAME, content: Buffer.from(`${buildSampleHeader({ version: '2.3.2-canary.13' })}\nconsole.log("v13")\n`) },
      ],
      compareResponses: {
        [`${COMMIT_SHA}...main`]: 'identical',
        [`${OLD_SHA}...${COMMIT_SHA}`]: 'ahead',
      },
    })

    await publishPreviewRelease({
      github: mock.github,
      context: {
        eventName: 'workflow_run',
        repo: { owner: 'cbingb666', repo: '115master' },
        serverUrl: 'https://github.com',
        runId: 889,
      },
      core: { info: () => {}, warning: () => {} },
      commitSha: COMMIT_SHA,
      distDir: dir,
      nonce: 'n1',
      runGit: args => (args[0] === 'tag' ? 'v2.3.1\n' : `${COMMIT_SHA}\u001Ffeat: update preview\n`),
    })

    const opNames = mock.calls.map(([op, a, b]) => `${op}:${a}:${b ?? ''}`)
    const stageUserIdx = opNames.indexOf(`uploadReleaseAsset:101:${USERSCRIPT_FILENAME}.staging-n1`)
    const stageMetaIdx = opNames.indexOf(`uploadReleaseAsset:101:${META_FILENAME}.staging-n1`)
    const swapUserIdx = opNames.findIndex(x => x.startsWith('updateReleaseAsset:') && x.endsWith(`:${USERSCRIPT_FILENAME}`))
    const swapMetaIdx = opNames.findIndex(x => x.startsWith('updateReleaseAsset:') && x.endsWith(`:${META_FILENAME}`))
    const tagIdx = opNames.findIndex(x => x.startsWith('updateRef:tags/preview:'))
    const releaseIdx = opNames.findIndex(x => x.startsWith('updateRelease:101:'))

    assert.ok(stageUserIdx >= 0 && stageMetaIdx > stageUserIdx)
    assert.ok(swapUserIdx > stageMetaIdx && swapMetaIdx > swapUserIdx)
    assert.ok(tagIdx > swapMetaIdx && releaseIdx > tagIdx)

    assert.equal(mock.state().tagSha, COMMIT_SHA)
    assert.equal(mock.state().release.name, '预览版 v2.3.2-canary.14')
    assert.deepEqual(mock.state().assets.map(a => [a.name, a.version]), [
      [USERSCRIPT_FILENAME, '2.3.2-canary.14'],
      [META_FILENAME, '2.3.2-canary.14'],
    ])
  }
  finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('publishPreviewRelease rejects same-SHA version downgrade before making any remote writes', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'preview-release-downgrade-'))
  try {
    writeFileSync(join(dir, USERSCRIPT_FILENAME), `${buildSampleHeader({ version: '2.3.2-canary.12' })}\nconsole.log("v12")\n`)
    writeFileSync(join(dir, META_FILENAME), `${buildSampleHeader({ version: '2.3.2-canary.12' })}\n`)

    const mock = createStatefulGithubMock({
      initialTagSha: COMMIT_SHA,
      initialRelease: { id: 101, tag_name: PREVIEW_TAG, name: '预览版 v2.3.2-canary.13', body: '', prerelease: true, draft: false },
      initialAssets: [
        { id: 201, name: META_FILENAME, content: Buffer.from(buildSampleHeader({ version: '2.3.2-canary.13' })) },
        { id: 202, name: USERSCRIPT_FILENAME, content: Buffer.from(`${buildSampleHeader({ version: '2.3.2-canary.13' })}\nconsole.log("v13")\n`) },
      ],
      compareResponses: {
        [`${COMMIT_SHA}...main`]: 'identical',
      },
    })

    await assert.rejects(
      () => publishPreviewRelease({
        github: mock.github,
        context: {
          eventName: 'workflow_dispatch',
          repo: { owner: 'cbingb666', repo: '115master' },
          serverUrl: 'https://github.com',
          runId: 888,
        },
        core: { info: () => {}, warning: () => {} },
        commitSha: COMMIT_SHA,
        distDir: dir,
      }),
      /Refusing to downgrade preview release from live v2\.3\.2-canary\.13 to older v2\.3\.2-canary\.12/,
    )

    assert.equal(mock.calls.some(([op]) => ['uploadReleaseAsset', 'updateReleaseAsset', 'deleteReleaseAsset', 'updateRef', 'updateRelease'].includes(op)), false)
  }
  finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('failure injection: 502 during staging, mid-swap, or updateRelease rolls back cleanly to original assets and tag', async () => {
  const scenarios = [
    {
      name: '502 while staging .meta.js',
      failOn: (op, params) => op === 'uploadReleaseAsset' && params.name === `${META_FILENAME}.staging-n2`,
    },
    {
      name: '502 while swapping .meta.js after .user.js swapped',
      failOn: (op, params) => op === 'updateReleaseAsset' && params.asset_id !== 201 && params.name === META_FILENAME,
    },
    {
      name: '502 during updateRef after both assets swapped',
      failOn: (op, params) => op === 'updateRef' && params.sha === COMMIT_SHA,
    },
    {
      name: '502 during updateRelease after preview tag moved',
      failOn: op => op === 'updateRelease',
    },
  ]

  for (const scenario of scenarios) {
    const dir = mkdtempSync(join(tmpdir(), 'preview-release-rollback-'))
    try {
      writeFileSync(join(dir, USERSCRIPT_FILENAME), `${buildSampleHeader({ version: '2.3.2-canary.14' })}\nconsole.log("v14")\n`)
      writeFileSync(join(dir, META_FILENAME), `${buildSampleHeader({ version: '2.3.2-canary.14' })}\n`)

      const mock = createStatefulGithubMock({
        initialTagSha: OLD_SHA,
        initialRelease: { id: 101, tag_name: PREVIEW_TAG, name: '预览版 v2.3.2-canary.13', body: 'old body', prerelease: true, draft: false },
        initialAssets: [
          { id: 201, name: META_FILENAME, content: Buffer.from(buildSampleHeader({ version: '2.3.2-canary.13' })) },
          { id: 202, name: USERSCRIPT_FILENAME, content: Buffer.from(`${buildSampleHeader({ version: '2.3.2-canary.13' })}\nconsole.log("v13")\n`) },
        ],
        compareResponses: {
          [`${COMMIT_SHA}...main`]: 'identical',
          [`${OLD_SHA}...${COMMIT_SHA}`]: 'ahead',
        },
        failOn: scenario.failOn,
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
          core: { info: () => {}, warning: () => {} },
          commitSha: COMMIT_SHA,
          distDir: dir,
          nonce: 'n2',
          runGit: args => (args[0] === 'tag' ? 'v2.3.1\n' : `${COMMIT_SHA}\u001Ffeat: fail test\n`),
        }),
        /Simulated 502/,
        scenario.name,
      )

      const after = mock.state()
      assert.equal(after.tagSha, OLD_SHA, `${scenario.name}: preview tag must be restored`)
      assert.equal(after.release.name, '预览版 v2.3.2-canary.13', `${scenario.name}: release title must remain unchanged`)
      assert.deepEqual(
        after.assets.map(a => [a.name, a.version]).sort(),
        [
          [META_FILENAME, '2.3.2-canary.13'],
          [USERSCRIPT_FILENAME, '2.3.2-canary.13'],
        ],
        `${scenario.name}: live assets must be fully restored with no leftover temp assets`,
      )
    }
    finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }
})
