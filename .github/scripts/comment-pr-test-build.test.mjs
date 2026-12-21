import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import { readFileSync } from 'node:fs'
// oxlint-disable-next-line vitest/no-import-node-test -- Keep workflow tests runnable with Node alone.
import test from 'node:test'
import comment from './comment-pr-test-build.mjs'
import { createZip, defaultR2Env, entries, merge, merge7, setup, sha, validUserscript } from './pr-build-fixture.mjs'
import { MAX_USERSCRIPT_BYTES, REQUIRED_R2_ENV_KEYS } from './pr-build-r2.mjs'

const marker = '<!-- 115master-pr-test-build run:123 attempt:1 -->'

test('uploads extracted 115master.user.js to R2 and creates one PR comment with install and ZIP links', async () => {
  const state = setup()
  await comment(state)

  assert.equal(state.downloads.length, 1)
  assert.deepEqual(state.downloads[0], {
    owner: 'owner',
    repo: 'repo',
    artifact_id: 789,
    archive_format: 'zip',
  })

  assert.equal(state.uploads.length, 4)
  assert.equal(
    state.uploads[0].url,
    `https://account.r2.cloudflarestorage.com/115master-pr-builds/pr/404/${merge7}/115master.user.js`,
  )
  assert.match(state.uploads[1].url, /115master\.meta\.js$/)
  assert.match(state.uploads[3].url, /115master-magnet\.meta\.js$/)
  assert.match(state.uploads[2].url, /115master-magnet\.user\.js$/)
  assert.match(Buffer.from(state.uploads[2].init.body).toString('utf8'), /115Master Magnet Helper/)
  assert.equal(state.uploads[0].init.method, 'PUT')
  assert.equal(state.uploads[0].init.headers['Content-Type'], 'text/javascript; charset=utf-8')
  assert.equal(state.uploads[0].init.headers['Cache-Control'], 'public, max-age=31536000, immutable')
  assert.equal(
    Object.keys(state.uploads[0].init.headers).some(name => name.toLowerCase() === 'content-disposition'),
    false,
  )
  assert.equal(Buffer.from(state.uploads[0].init.body).toString('utf8'), validUserscript)

  assert.equal(state.writes.length, 1)
  assert.equal(state.writes[0].action, 'create')
  assert.equal(state.writes[0].issue_number, 404)
  assert.equal(state.writes[0].body, [
    '<!-- 115master-pr-test-build run:123 attempt:1 -->',
    '### PR 测试脚本',
    '',
    `[安装 115Master](https://pr-builds.example.com/pr/404/${merge7}/115master.user.js) · [安装 115Master Magnet Helper](https://pr-builds.example.com/pr/404/${merge7}/115master-magnet.user.js) · [下载完整测试包（ZIP）](https://github.com/owner/repo/actions/runs/123/artifacts/789)`,
    '',
    `PR 提交：\`${sha}\``,
    `构建提交：\`${merge}\``,
    '',
    '> 点击后将在脚本管理器中打开安装或更新确认页。',
    '',
    '[查看 CI 检查](https://github.com/owner/repo/actions/runs/123)',
  ].join('\n'))
  assert.equal(state.messages.some(message => message.includes(defaultR2Env.R2_SECRET_ACCESS_KEY)), false)
})

test('updates the existing GitHub Actions comment instead of adding another', async () => {
  const state = setup({
    comments: [{ id: 99, user: { login: 'github-actions[bot]' }, body: '<!-- 115master-pr-test-build run:122 attempt:1 -->\nOld build' }],
  })
  await comment(state)
  assert.equal(state.uploads.length, 4)
  assert.equal(state.writes.length, 1)
  assert.equal(state.writes[0].action, 'update')
  assert.equal(state.writes[0].comment_id, 99)
})

test('does not overwrite a human comment containing the same marker', async () => {
  const state = setup({ comments: [{ id: 99, user: { login: 'maintainer' }, body: marker }] })
  await comment(state)
  assert.equal(state.writes[0].action, 'create')
})

test('ignores an old build after the PR head changes without requiring R2 configuration', async () => {
  const state = setup({ head: 'c'.repeat(40), env: {} })
  await comment(state)
  assert.equal(state.downloads.length, 0)
  assert.equal(state.uploads.length, 0)
  assert.equal(state.writes.length, 0)
})

test('does not post or require R2 config when the build ZIP is skipped, duplicated, or expired', async () => {
  const cases = [
    [],
    [{ id: 789, name: `115master-pr-404-${merge}`, expired: true }],
    [
      { id: 789, name: `115master-pr-404-${merge}`, expired: false },
      { id: 790, name: `115master-pr-404-${sha}`, expired: false },
    ],
  ]
  for (const artifacts of cases) {
    const state = setup({ artifacts, env: {} })
    await comment(state)
    assert.equal(state.downloads.length, 0)
    assert.equal(state.uploads.length, 0)
    assert.equal(state.writes.length, 0)
  }
})

test('an older run cannot replace the latest comment and skips R2 checks', async () => {
  const state = setup({
    env: {},
    comments: [{ id: 99, user: { login: 'github-actions[bot]' }, body: '<!-- 115master-pr-test-build run:124 attempt:1 -->\nNew build' }],
  })
  await comment(state)
  assert.equal(state.downloads.length, 0)
  assert.equal(state.uploads.length, 0)
  assert.equal(state.writes.length, 0)
})

test('an older attempt cannot overwrite a newer attempt from the same run', async () => {
  const state = setup({
    fork: true,
    env: {},
    comments: [{ id: 99, user: { login: 'github-actions[bot]' }, body: '<!-- 115master-pr-test-build run:123 attempt:2 -->\nNew attempt' }],
  })
  await comment(state)
  assert.equal(state.downloads.length, 0)
  assert.equal(state.uploads.length, 0)
  assert.equal(state.writes.length, 0)
})

test('workflow_run handles an external fork PR even when pull_requests is empty', async () => {
  const state = setup({ fork: true })
  await comment(state)
  assert.equal(state.uploads.length, 4)
  assert.equal(state.writes.length, 1)
  assert.equal(state.writes[0].issue_number, 404)
  assert.match(state.writes[0].body, new RegExp(`https://pr-builds\\.example\\.com/pr/404/${merge7}/115master\\.user\\.js`))
})

test('repeating the notification for the same build skips download, R2 upload, and comment update', async () => {
  const first = setup()
  await comment(first)

  const again = setup({
    fork: true,
    comments: [{ id: 99, user: { login: 'github-actions[bot]' }, body: first.writes[0].body }],
  })
  await comment(again)
  assert.equal(again.downloads.length, 0)
  assert.equal(again.uploads.length, 0)
  assert.equal(again.writes.length, 0)

  const againWithOnlyPublicBase = setup({
    env: { R2_PUBLIC_BASE_URL: defaultR2Env.R2_PUBLIC_BASE_URL },
    comments: [{ id: 99, user: { login: 'github-actions[bot]' }, body: first.writes[0].body }],
  })
  await comment(againWithOnlyPublicBase)
  assert.equal(againWithOnlyPublicBase.downloads.length, 0)
  assert.equal(againWithOnlyPublicBase.uploads.length, 0)
  assert.equal(againWithOnlyPublicBase.writes.length, 0)
})

test('does not announce a build for a closed PR or a different head repository', async () => {
  for (const options of [{ closed: true, env: {} }, { fork: true, repository: 3, env: {} }]) {
    const state = setup(options)
    await comment(state)
    assert.equal(state.downloads.length, 0)
    assert.equal(state.uploads.length, 0)
    assert.equal(state.writes.length, 0)
  }
})

test('does not process workflows unrelated to pull requests', async () => {
  const state = setup({ fork: true, env: {} })
  state.context.payload.workflow_run.event = 'push'
  state.github.paginate = () => {
    throw new Error('The API should not be called')
  }
  await comment(state)
  assert.equal(state.writes.length, 0)
})

test('throws with missing R2 env variable names when any required R2 config is absent', async () => {
  for (const omitted of REQUIRED_R2_ENV_KEYS) {
    const partialEnv = { ...defaultR2Env }
    delete partialEnv[omitted]
    const state = setup({ env: partialEnv })
    await assert.rejects(
      () => comment(state),
      error => error.message.includes(omitted),
    )
    assert.equal(state.downloads.length, 0)
    assert.equal(state.uploads.length, 0)
    assert.equal(state.writes.length, 0)
  }

  const unconfiguredFork = setup({ env: {} })
  await assert.rejects(
    () => comment(unconfiguredFork),
    (error) => {
      for (const key of REQUIRED_R2_ENV_KEYS)
        assert.ok(error.message.includes(key))
      return true
    },
  )
  assert.equal(unconfiguredFork.downloads.length, 0)
  assert.equal(unconfiguredFork.writes.length, 0)
})

test('throws on invalid R2_ENDPOINT or R2_PUBLIC_BASE_URL before downloading or uploading', async () => {
  for (const field of ['R2_ENDPOINT', 'R2_PUBLIC_BASE_URL']) {
    for (const badValue of ['http://insecure.example.com', 'not-a-valid-url']) {
      const state = setup({ env: { ...defaultR2Env, [field]: badValue } })
      await assert.rejects(
        () => comment(state),
        new RegExp(`Invalid ${field}`),
      )
      assert.equal(state.downloads.length, 0)
      assert.equal(state.uploads.length, 0)
      assert.equal(state.writes.length, 0)
    }
  }
})

test('rejects missing userscript, oversized userscript, or invalid UserScript header/footer before uploading', async () => {
  const missingScriptZip = createZip([{ name: '115master.meta.js', content: validUserscript }])
  const missingState = setup({ zipData: missingScriptZip })
  await assert.rejects(() => comment(missingState), /Missing 115master\.user\.js/)
  assert.equal(missingState.uploads.length, 0)
  assert.equal(missingState.writes.length, 0)

  const oversizedState = setup({
    extractUserscript: () => Buffer.alloc(MAX_USERSCRIPT_BYTES + 1, 'a'),
  })
  await assert.rejects(() => comment(oversizedState), /exceeds maximum size/)
  assert.equal(oversizedState.uploads.length, 0)
  assert.equal(oversizedState.writes.length, 0)

  const badHeaderZip = createZip([{ name: '115master.user.js', content: 'console.log("not a userscript")' }])
  const badHeaderState = setup({ zipData: badHeaderZip })
  await assert.rejects(() => comment(badHeaderState), /==UserScript==/)
  assert.equal(badHeaderState.uploads.length, 0)
  assert.equal(badHeaderState.writes.length, 0)
})

test('fails without posting comment or leaking credentials when R2 upload rejects', async () => {
  const state = setup({
    async fetchImpl() {
      return new Response(`Denied ${defaultR2Env.R2_ACCESS_KEY_ID} ${defaultR2Env.R2_SECRET_ACCESS_KEY}`, { status: 403 })
    },
  })
  await assert.rejects(
    () => comment(state),
    error => /HTTP 403/.test(error.message)
      && !error.message.includes(defaultR2Env.R2_ACCESS_KEY_ID)
      && !error.message.includes(defaultR2Env.R2_SECRET_ACCESS_KEY),
  )
  assert.equal(state.writes.length, 0)
})

test('pr-build-comment.yml listens to PR Preview workflow and keeps secrets off pull_request', () => {
  const workflowsDir = new URL('../workflows/', import.meta.url)
  const previewWorkflow = readFileSync(new URL('pr-preview.yml', workflowsDir), 'utf8')
  const commentWorkflow = readFileSync(new URL('pr-build-comment.yml', workflowsDir), 'utf8')

  assert.match(previewWorkflow, /^name:\s*PR Preview\r?$/m)
  assert.doesNotMatch(previewWorkflow, /R2_ACCESS_KEY_ID|R2_SECRET_ACCESS_KEY|secrets\./)
  assert.match(commentWorkflow, /workflows:\s*\[PR Preview(?:,\s*CI)?\]/)
})

test('rejects incomplete, mixed-channel, stale or renamed helper files before publishing either script', async () => {
  for (const invalid of [
    entries.slice(0, 3),
    ...[
      ['115master-magnet.meta.js', '115master.meta.js'],
      ['@icon', '@missing-icon'],
      ['-pr.404.7', '-pr.404.6'],
      ['115Master Magnet Helper', '115Master Magnet Helper\n// @name:zh-CN 旧名称'],
      [merge7, '1234567'],
    ].map(([from, to]) => entries.map(file => file.name.includes('-magnet')
      ? { ...file, content: file.content.replace(from, to) }
      : file)),
  ]) {
    const state = setup({ zipData: createZip(invalid) })
    await assert.rejects(() => comment(state), /115master-magnet/)
    assert.equal(state.uploads.length, 0)
    assert.equal(state.writes.length, 0)
  }
})

test('an incomplete workflow must not announce its ZIP even if that upload succeeded', async () => {
  for (const conclusion of ['failure', 'cancelled', 'timed_out', null]) {
    const state = setup()
    state.context.payload.workflow_run.conclusion = conclusion
    await comment(state)
    assert.equal(state.downloads.length, 0)
    assert.equal(state.uploads.length, 0)
    assert.equal(state.writes.length, 0)
  }
})

test('rejects each missing ZIP entry before any R2 upload', async () => {
  for (const omitted of entries) {
    const state = setup({ zipData: createZip(entries.filter(file => file !== omitted)) })
    await assert.rejects(() => comment(state), /Missing/)
    assert.equal(state.uploads.length, 0)
    assert.equal(state.writes.length, 0)
  }
})

test('each failed R2 PUT keeps the previous comment and a retry publishes all four files', async () => {
  const comments = [{ id: 99, user: { login: 'github-actions[bot]' }, body: '<!-- 115master-pr-test-build run:122 attempt:1 -->' }]
  for (const omitted of entries) {
    const state = setup({
      comments,
      fetchImpl: async url => new Response(null, { status: url.endsWith(omitted.name) ? 503 : 200 }),
    })
    await assert.rejects(() => comment(state), /HTTP 503/)
    assert.equal(state.writes.length, 0)
    const retry = setup({ comments, attempt: 2 })
    await comment(retry)
    assert.equal(retry.uploads.length, 4)
    assert.equal(retry.writes.length, 1)
    assert.equal(retry.writes[0].comment_id, 99)
  }
})
