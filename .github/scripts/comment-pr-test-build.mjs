import { env as processEnv } from 'node:process'
import {
  buildPrScriptKey,
  buildPublicScriptUrl,
  extractZipFile,
  resolveR2Config,
  tryParsePublicBaseUrl,
  uploadToR2,
  USERSCRIPT_FILENAME,
  validateUserscript,
} from './pr-build-r2.mjs'
import { SCRIPT_FILES, verifyArtifacts } from './userscript-artifacts.mjs'

const HELPER_FILENAME = '115master-magnet.user.js'

function formatCommentBody({ run, buildSha, runUrl, zipArtifactId, scriptUrl, helperUrl }) {
  return [
    `<!-- 115master-pr-test-build run:${run.id} attempt:${run.run_attempt} -->`,
    '### PR 测试脚本',
    '',
    `[安装 115Master](${scriptUrl}) · [安装 115Master Magnet Helper](${helperUrl}) · [下载完整测试包（ZIP）](${runUrl}/artifacts/${zipArtifactId})`,
    '',
    `PR 提交：\`${run.head_sha}\``,
    `构建提交：\`${buildSha}\``,
    '',
    '> 点击后将在脚本管理器中打开安装或更新确认页。',
    '',
    `[查看 CI 检查](${runUrl})`,
  ].join('\n')
}

export default async function comment({
  github,
  context,
  core,
  env = processEnv,
  extractUserscript = zipData => extractZipFile(zipData, USERSCRIPT_FILENAME),
  uploadUserscript = uploadToR2,
  fetchImpl,
}) {
  const run = context.payload.workflow_run ?? {
    id: context.runId,
    run_attempt: Number(env.GITHUB_RUN_ATTEMPT || 1),
    event: context.eventName,
    head_sha: context.payload.pull_request?.head.sha,
    head_repository: context.payload.pull_request?.head.repo,
  }
  if (run.event !== 'pull_request' || (context.payload.workflow_run && run.conclusion !== 'success'))
    return

  const repo = context.repo
  const artifacts = await github.paginate(github.rest.actions.listWorkflowRunArtifacts, {
    ...repo,
    run_id: run.id,
    per_page: 100,
  })
  const archives = artifacts.filter(artifact => /^115master-pr-\d+-[a-f0-9]{40}$/.test(artifact.name) && !artifact.expired)
  if (archives.length !== 1) {
    core.info('No complete PR test build to announce.')
    return
  }

  const archive = archives[0]
  const build = archive.name.match(/^115master-pr-(\d+)-([a-f0-9]{40})$/)
  const number = Number(build[1])
  const buildSha = build[2]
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

  const runUrl = `${context.serverUrl}/${repo.owner}/${repo.repo}/actions/runs/${run.id}`
  const key = buildPrScriptKey(number, buildSha)
  const helperKey = key.replace(USERSCRIPT_FILENAME, HELPER_FILENAME)
  const renderBody = baseUrl => formatCommentBody({
    run,
    buildSha,
    runUrl,
    zipArtifactId: archive.id,
    scriptUrl: buildPublicScriptUrl(baseUrl, key),
    helperUrl: buildPublicScriptUrl(baseUrl, helperKey),
  })
  const previewBaseUrl = existing ? tryParsePublicBaseUrl(env.R2_PUBLIC_BASE_URL) : null
  if (previewBaseUrl && existing.body === renderBody(previewBaseUrl))
    return

  const config = resolveR2Config(env)
  const body = renderBody(config.publicBaseUrl)

  const download = await github.rest.actions.downloadArtifact({
    ...repo,
    artifact_id: archive.id,
    archive_format: 'zip',
  })
  const files = {}
  for (const name of SCRIPT_FILES) {
    files[name] = validateUserscript(name === USERSCRIPT_FILENAME
      ? await extractUserscript(download.data)
      : extractZipFile(download.data, name))
  }
  const sha = buildSha.slice(0, 7)
  verifyArtifacts(files, {
    badge: 'PR',
    base: buildPublicScriptUrl(config.publicBaseUrl, `pr/${number}/${sha}`),
    marker: `[PR #${number} · ${sha}]`,
    suffix: `-pr.${number}.${run.run_number}`,
  })
  for (const [name, buffer] of Object.entries(files)) {
    const target = key.replace(USERSCRIPT_FILENAME, name)
    await uploadUserscript({
      config,
      key: target,
      body: buffer,
      ...(fetchImpl ? { fetchImpl } : {}),
    })
  }

  const result = existing
    ? await github.rest.issues.updateComment({ ...repo, comment_id: existing.id, body })
    : await github.rest.issues.createComment({ ...repo, issue_number: number, body })
  core.info(`PR test build comment: ${result.data.html_url}`)
}
