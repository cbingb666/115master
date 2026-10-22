import assert from 'node:assert/strict'
// eslint-disable-next-line test/no-import-node-test -- Keep workflow tests runnable with Node alone.
import test from 'node:test'
import comment from './comment-pr-test-build.mjs'

const sha = 'a'.repeat(40)
const merge = 'b'.repeat(40)
const marker = '<!-- 115master-pr-test-build run:123 attempt:1 -->'

function setup(options = {}) {
  const writes = []
  const messages = []
  const artifacts = options.artifacts ?? [
    { id: 456, name: '115master.user.js', expired: false },
    { id: 789, name: `115master-pr-404-${merge}`, expired: false },
  ]
  const comments = options.comments ?? []
  const pull = {
    state: options.closed ? 'closed' : 'open',
    head: { sha: options.head ?? sha, repo: { id: options.repository ?? (options.fork ? 2 : 1) } },
  }
  const github = {
    rest: {
      actions: { listWorkflowRunArtifacts() {} },
      pulls: { async get() { return { data: pull } } },
      issues: {
        listComments() {},
        async createComment(input) {
          writes.push({ action: 'create', ...input })
          return { data: { html_url: 'https://github.com/owner/repo/pull/404#issuecomment-1' } }
        },
        async updateComment(input) {
          writes.push({ action: 'update', ...input })
          return { data: { html_url: 'https://github.com/owner/repo/pull/404#issuecomment-1' } }
        },
      },
    },
    async paginate(endpoint) {
      if (endpoint === this.rest.actions.listWorkflowRunArtifacts)
        return artifacts
      if (endpoint === this.rest.issues.listComments)
        return comments
      throw new Error('Unexpected API endpoint')
    },
  }
  const context = {
    repo: { owner: 'owner', repo: 'repo' },
    serverUrl: 'https://github.com',
    eventName: options.fork ? 'workflow_run' : 'pull_request',
    runId: 123,
    payload: options.fork
      ? { workflow_run: { id: 123, run_attempt: 1, event: 'pull_request', head_sha: sha, head_repository: { id: 2 }, pull_requests: [] } }
      : { pull_request: { number: 404, head: { sha, repo: { id: 1 } } } },
  }
  const core = {
    info(message) {
      messages.push(message)
    },
  }
  return { github, context, core, writes, messages }
}

test('creates one PR comment with the direct script and ZIP download links', async () => {
  const state = setup()
  await comment(state)
  assert.equal(state.writes.length, 1)
  assert.equal(state.writes[0].action, 'create')
  assert.equal(state.writes[0].issue_number, 404)
  assert.match(state.writes[0].body, /直接下载 115master\.user\.js/)
  assert.match(state.writes[0].body, /runs\/123\/artifacts\/456/)
  assert.match(state.writes[0].body, /runs\/123\/artifacts\/789/)
  assert.ok(state.writes[0].body.includes(sha))
  assert.ok(state.writes[0].body.includes(merge))
  assert.match(state.writes[0].body, /默认保留/)
})

test('updates the existing GitHub Actions comment instead of adding another', async () => {
  const state = setup({ comments: [{ id: 99, user: { login: 'github-actions[bot]' }, body: '<!-- 115master-pr-test-build run:122 attempt:1 -->\nOld build' }] })
  await comment(state)
  assert.equal(state.writes.length, 1)
  assert.equal(state.writes[0].action, 'update')
  assert.equal(state.writes[0].comment_id, 99)
})

test('does not overwrite a human comment containing the same marker', async () => {
  const state = setup({ comments: [{ id: 99, user: { login: 'maintainer' }, body: marker }] })
  await comment(state)
  assert.equal(state.writes[0].action, 'create')
})

test('ignores an old build after the PR head changes', async () => {
  const state = setup({ head: 'c'.repeat(40) })
  await comment(state)
  assert.equal(state.writes.length, 0)
})

test('does not post when the build is skipped, incomplete or expired', async () => {
  for (const artifacts of [[], [{ id: 789, name: `115master-pr-404-${merge}` }], [{ id: 456, name: '115master.user.js', expired: true }, { id: 789, name: `115master-pr-404-${merge}` }]]) {
    const state = setup({ artifacts })
    await comment(state)
    assert.equal(state.writes.length, 0)
  }
})

test('an older run cannot replace the latest comment', async () => {
  const state = setup({ comments: [{ id: 99, user: { login: 'github-actions[bot]' }, body: '<!-- 115master-pr-test-build run:124 attempt:1 -->\nNew build' }] })
  await comment(state)
  assert.equal(state.writes.length, 0)
})

test('workflow_run handles a fork even when its pull_requests list is empty', async () => {
  const state = setup({ fork: true })
  await comment(state)
  assert.equal(state.writes[0].issue_number, 404)
  assert.match(state.writes[0].body, /runs\/123\/artifacts\/456/)
})

test('repeating the notification for the same build does not edit the comment', async () => {
  const state = setup()
  await comment(state)
  const again = setup({ fork: true, comments: [{ id: 99, user: { login: 'github-actions[bot]' }, body: state.writes[0].body }] })
  await comment(again)
  assert.equal(again.writes.length, 0)
})

test('does not announce a build for a closed PR or a different head repository', async () => {
  for (const options of [{ closed: true }, { fork: true, repository: 3 }]) {
    const state = setup(options)
    await comment(state)
    assert.equal(state.writes.length, 0)
  }
})

test('does not process workflows unrelated to pull requests', async () => {
  const state = setup({ fork: true })
  state.context.payload.workflow_run.event = 'push'
  state.github.paginate = () => {
    throw new Error('The API should not be called')
  }
  await comment(state)
  assert.equal(state.writes.length, 0)
})

test('an older attempt cannot overwrite a newer attempt from the same run', async () => {
  const state = setup({ fork: true, comments: [{ id: 99, user: { login: 'github-actions[bot]' }, body: '<!-- 115master-pr-test-build run:123 attempt:2 -->\nNew attempt' }] })
  await comment(state)
  assert.equal(state.writes.length, 0)
})
