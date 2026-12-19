import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
// eslint-disable-next-line test/no-import-node-test -- Keep workflow tests runnable with Node alone.
import test from 'node:test'
import {
  collectChangesSinceStable,
  formatPreviewReleaseBody,
  formatPreviewReleaseTitle,
  isCommitBehindPreview,
  META_FILENAME,
  parsePreviewUserscriptHeader,
  planPreviewRelease,
  PREVIEW_TAG,
  publishPreviewRelease,
  shouldPublishFromCiJobs,
  USERSCRIPT_FILENAME,
  validatePreviewArtifacts,
} from './publish-preview-release.mjs'

const REPO_URL = 'https://github.com/cbingb666/115master'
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
  assert.match(body, /feat: 新增预览版自动发布/)
  assert.match(body, /其余 2 条提交请查看完整对比/)
  assert.match(body, /https:\/\/github\.com\/cbingb666\/115master\/releases\/download\/preview\/115master\.user\.js/)
  assert.match(body, /https:\/\/github\.com\/cbingb666\/115master\/releases\/latest\/download\/115master\.user\.js/)
  assert.match(body, /设置 → 关于/)
  assert.match(body, /https:\/\/github\.com\/cbingb666\/115master\/actions\/runs\/999/)
})

test('isCommitBehindPreview skips strictly older commits while allowing retries on the same commit', () => {
  const previewSha = 'f'.repeat(40)

  assert.equal(isCommitBehindPreview({
    targetSha: COMMIT_SHA,
    runGit: () => {
      throw new Error('missing tag')
    },
  }), false)

  assert.equal(isCommitBehindPreview({
    targetSha: previewSha,
    runGit: () => `${previewSha}\n`,
  }), false)

  assert.equal(isCommitBehindPreview({
    targetSha: COMMIT_SHA,
    runGit: (args) => {
      if (args[0] === 'rev-parse')
        return `${previewSha}\n`
      if (args[0] === 'merge-base')
        return ''
      throw new Error('unexpected')
    },
  }), true)

  assert.equal(isCommitBehindPreview({
    targetSha: COMMIT_SHA,
    runGit: (args) => {
      if (args[0] === 'rev-parse')
        return `${previewSha}\n`
      throw new Error('not ancestor')
    },
  }), false)
})

test('planPreviewRelease skips docs-only CI runs and allows workflow_dispatch', async () => {
  const logs = []
  const core = { info: message => logs.push(message) }
  const contextBase = {
    repo: { owner: 'cbingb666', repo: '115master' },
    sha: COMMIT_SHA,
  }

  const manual = await planPreviewRelease({
    github: {},
    context: { ...contextBase, eventName: 'workflow_dispatch' },
    core,
  })
  assert.deepEqual(manual, { shouldPublish: true, targetSha: COMMIT_SHA })

  const docsOnly = await planPreviewRelease({
    github: {
      paginate: async () => [
        { name: 'Changes', conclusion: 'success' },
        { name: 'Lint', conclusion: 'success' },
        { name: 'Build', conclusion: 'skipped' },
      ],
      rest: { actions: { listJobsForWorkflowRun: () => {} } },
    },
    context: {
      ...contextBase,
      eventName: 'workflow_run',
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
    runGit: () => {
      throw new Error('no preview tag')
    },
  })
  assert.deepEqual(docsOnly, { shouldPublish: false, targetSha: '' })
})

test('publishPreviewRelease creates draft on first run, uploads .user.js before .meta.js, then publishes prerelease', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'preview-release-test-'))
  try {
    writeFileSync(join(dir, USERSCRIPT_FILENAME), `${buildSampleHeader()}\nconsole.log("preview")\n`)
    writeFileSync(join(dir, META_FILENAME), `${buildSampleHeader()}\n`)

    const calls = []
    const github = {
      paginate: async (fn) => {
        if (fn === github.rest.repos.listReleases)
          return []
        if (fn === github.rest.repos.listReleaseAssets)
          return []
        return []
      },
      rest: {
        git: {
          updateRef: async (params) => {
            calls.push(['updateRef', params.ref, params.sha])
            const err = new Error('Reference does not exist')
            err.status = 422
            throw err
          },
          createRef: async (params) => {
            calls.push(['createRef', params.ref, params.sha])
          },
        },
        repos: {
          getReleaseByTag: async () => {
            const err = new Error('Not Found')
            err.status = 404
            throw err
          },
          listReleases: async () => [],
          createRelease: async (params) => {
            calls.push(['createRelease', params.tag_name, params.prerelease, params.draft, params.make_latest])
            return { data: { id: 101, tag_name: params.tag_name } }
          },
          listReleaseAssets: async () => [],
          deleteReleaseAsset: async (params) => {
            calls.push(['deleteReleaseAsset', params.asset_id])
          },
          uploadReleaseAsset: async (params) => {
            calls.push(['uploadReleaseAsset', params.release_id, params.name])
          },
          updateRelease: async (params) => {
            calls.push(['updateRelease', params.release_id, params.prerelease, params.draft, params.make_latest, params.name])
            return { data: { html_url: `${REPO_URL}/releases/tag/${PREVIEW_TAG}` } }
          },
        },
      },
    }

    const result = await publishPreviewRelease({
      github,
      context: {
        repo: { owner: 'cbingb666', repo: '115master' },
        serverUrl: 'https://github.com',
        runId: 888,
      },
      core: { info: () => {} },
      commitSha: COMMIT_SHA,
      distDir: dir,
      runGit: (args) => {
        if (args[0] === 'tag')
          return 'v2.3.1\n'
        return `${COMMIT_SHA}\u001Ffeat: test preview release\n`
      },
    })

    assert.equal(result.version, '2.3.2-canary.12')
    assert.equal(result.releaseUrl, `${REPO_URL}/releases/tag/preview`)
    assert.deepEqual(calls, [
      ['updateRef', 'tags/preview', COMMIT_SHA],
      ['createRef', 'refs/tags/preview', COMMIT_SHA],
      ['createRelease', 'preview', true, true, 'false'],
      ['uploadReleaseAsset', 101, USERSCRIPT_FILENAME],
      ['uploadReleaseAsset', 101, META_FILENAME],
      ['updateRelease', 101, true, false, 'false', '预览版 v2.3.2-canary.12'],
    ])
  }
  finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('publishPreviewRelease updates existing preview release in-place and replaces .user.js before .meta.js', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'preview-release-update-test-'))
  try {
    writeFileSync(join(dir, USERSCRIPT_FILENAME), `${buildSampleHeader({ version: '2.3.2-canary.13' })}\nconsole.log("v13")\n`)
    writeFileSync(join(dir, META_FILENAME), `${buildSampleHeader({ version: '2.3.2-canary.13' })}\n`)

    const calls = []
    const github = {
      paginate: async (fn) => {
        if (fn === github.rest.repos.listReleaseAssets) {
          return [
            { id: 201, name: META_FILENAME },
            { id: 202, name: USERSCRIPT_FILENAME },
          ]
        }
        return []
      },
      rest: {
        git: {
          updateRef: async (params) => {
            calls.push(['updateRef', params.ref, params.sha, params.force])
          },
        },
        repos: {
          getReleaseByTag: async () => ({
            data: { id: 101, tag_name: PREVIEW_TAG },
          }),
          listReleaseAssets: async () => [],
          deleteReleaseAsset: async (params) => {
            calls.push(['deleteReleaseAsset', params.asset_id])
          },
          uploadReleaseAsset: async (params) => {
            calls.push(['uploadReleaseAsset', params.release_id, params.name])
          },
          updateRelease: async (params) => {
            calls.push(['updateRelease', params.release_id, params.prerelease, params.draft, params.make_latest])
            return { data: { html_url: `${REPO_URL}/releases/tag/${PREVIEW_TAG}` } }
          },
        },
      },
    }

    await publishPreviewRelease({
      github,
      context: {
        repo: { owner: 'cbingb666', repo: '115master' },
        serverUrl: 'https://github.com',
        runId: 889,
      },
      core: { info: () => {} },
      commitSha: COMMIT_SHA,
      distDir: dir,
      runGit: (args) => {
        if (args[0] === 'tag')
          return 'v2.3.1\n'
        return `${COMMIT_SHA}\u001Ffeat: update preview release\n`
      },
    })

    assert.deepEqual(calls, [
      ['updateRef', 'tags/preview', COMMIT_SHA, true],
      ['deleteReleaseAsset', 202],
      ['uploadReleaseAsset', 101, USERSCRIPT_FILENAME],
      ['deleteReleaseAsset', 201],
      ['uploadReleaseAsset', 101, META_FILENAME],
      ['updateRelease', 101, true, false, 'false'],
    ])
  }
  finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
