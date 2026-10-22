import { env } from 'node:process'

export default async function comment({ github, context, core }) {
  const run = context.payload.workflow_run ?? {
    id: context.runId,
    run_attempt: Number(env.GITHUB_RUN_ATTEMPT || 1),
    event: context.eventName,
    head_sha: context.payload.pull_request?.head.sha,
    head_repository: context.payload.pull_request?.head.repo,
  }
  if (run.event !== 'pull_request')
    return

  const repo = context.repo
  const artifacts = await github.paginate(github.rest.actions.listWorkflowRunArtifacts, {
    ...repo,
    run_id: run.id,
    per_page: 100,
  })
  const script = artifacts.find(artifact => artifact.name === '115master.user.js' && !artifact.expired)
  const archives = artifacts.filter(artifact => /^115master-pr-\d+-[a-f0-9]{40}$/.test(artifact.name) && !artifact.expired)
  if (!script || archives.length !== 1) {
    core.info('No complete PR test build to announce.')
    return
  }

  const build = archives[0].name.match(/^115master-pr-(\d+)-([a-f0-9]{40})$/)
  const number = Number(build[1])
  if (context.payload.pull_request && context.payload.pull_request.number !== number)
    return
  const pull = await github.rest.pulls.get({ ...repo, pull_number: number })
  if (pull.data.state !== 'open' || pull.data.head.sha !== run.head_sha
    || (run.head_repository && pull.data.head.repo?.id !== run.head_repository.id)) {
    core.info('The build no longer matches the open PR head.')
    return
  }

  const comments = await github.paginate(github.rest.issues.listComments, {
    ...repo,
    issue_number: number,
    per_page: 100,
  })
  const existing = comments.find(item => item.user?.login === 'github-actions[bot]'
    && item.body?.includes('<!-- 115master-pr-test-build run:'))
  const version = existing?.body.match(/<!-- 115master-pr-test-build run:(\d+) attempt:(\d+) -->/)
  if (version && (Number(version[1]) > run.id
    || (Number(version[1]) === run.id && Number(version[2]) > run.run_attempt))) {
    core.info('A newer build is already linked in the PR.')
    return
  }

  const url = `${context.serverUrl}/${repo.owner}/${repo.repo}/actions/runs/${run.id}`
  const body = [
    `<!-- 115master-pr-test-build run:${run.id} attempt:${run.run_attempt} -->`,
    '### PR 测试脚本',
    '',
    `[直接下载 115master.user.js](${url}/artifacts/${script.id}) · [下载完整测试包（ZIP）](${url}/artifacts/${archives[0].id})`,
    '',
    `PR 提交：\`${run.head_sha}\``,
    `构建提交：\`${build[2]}\``,
    '',
    `[查看 CI 检查](${url})`,
    '',
    '下载需登录 GitHub。产物使用仓库 Actions 的默认保留时长，到期自动删除。',
  ].join('\n')
  if (existing?.body === body)
    return
  const result = existing
    ? await github.rest.issues.updateComment({ ...repo, comment_id: existing.id, body })
    : await github.rest.issues.createComment({ ...repo, issue_number: number, body })
  core.info(`PR test build comment: ${result.data.html_url}`)
}
