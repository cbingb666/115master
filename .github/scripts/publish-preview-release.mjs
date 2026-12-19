import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { cwd as processCwd } from 'node:process'

export const PREVIEW_TAG = 'preview'
export const USERSCRIPT_FILENAME = '115master.user.js'
export const META_FILENAME = '115master.meta.js'
export const MAX_CHANGELOG_COMMITS = 20

const USERSCRIPT_BLOCK_RE = /\/\/ ==UserScript==[\s\S]*?\/\/ ==\/UserScript==/
const STABLE_TAG_RE = /^v\d+\.\d+\.\d+$/
const CANARY_VERSION_RE = /^\d+\.\d+\.\d+-canary\.[1-9]\d*$/
const HEX_SHA_RE = /^[0-9a-f]{40}$/i

function defaultRunGit(args, cwd) {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  })
}

function getHeaderValue(header, key) {
  const match = new RegExp(`^// @${key}\\s+(.+?)\\r?$`, 'm').exec(header)
  return match?.[1]?.trim()
}

export function shouldPublishFromCiJobs(jobs) {
  return Array.isArray(jobs)
    && jobs.some(job => job?.name === 'Build' && job?.conclusion === 'success')
}

export function parsePreviewUserscriptHeader(source, filename = USERSCRIPT_FILENAME) {
  const text = typeof source === 'string' ? source : source.toString('utf8')
  const header = USERSCRIPT_BLOCK_RE.exec(text)?.[0]
  if (!header)
    throw new Error(`${filename}: missing UserScript header`)

  const name = getHeaderValue(header, 'name')
  if (name !== '115Master')
    throw new Error(`${filename}: unexpected @name "${name ?? ''}"`)

  const namespace = getHeaderValue(header, 'namespace')
  if (namespace !== '115Master')
    throw new Error(`${filename}: unexpected @namespace "${namespace ?? ''}"`)

  const version = getHeaderValue(header, 'version')
  if (!version || !CANARY_VERSION_RE.test(version))
    throw new Error(`${filename}: @version "${version ?? ''}" does not match <next>-canary.<run_number>`)

  const description = getHeaderValue(header, 'description')
  if (!description || !description.startsWith('[Preview'))
    throw new Error(`${filename}: @description missing [Preview prefix`)

  const downloadURL = getHeaderValue(header, 'downloadURL')
  if (!downloadURL || !downloadURL.endsWith(`/releases/download/${PREVIEW_TAG}/${USERSCRIPT_FILENAME}`))
    throw new Error(`${filename}: unexpected @downloadURL "${downloadURL ?? ''}"`)

  const updateURL = getHeaderValue(header, 'updateURL')
  if (!updateURL || !updateURL.endsWith(`/releases/download/${PREVIEW_TAG}/${META_FILENAME}`))
    throw new Error(`${filename}: unexpected @updateURL "${updateURL ?? ''}"`)

  return { version, description, downloadURL, updateURL }
}

export function validatePreviewArtifacts({ userScript, metaScript, expectedVersion }) {
  const userHeader = parsePreviewUserscriptHeader(userScript, USERSCRIPT_FILENAME)
  const metaHeader = parsePreviewUserscriptHeader(metaScript, META_FILENAME)

  if (userHeader.version !== metaHeader.version) {
    throw new Error(
      `Artifact version mismatch: ${USERSCRIPT_FILENAME} (${userHeader.version}) vs ${META_FILENAME} (${metaHeader.version})`,
    )
  }
  if (expectedVersion && userHeader.version !== expectedVersion) {
    throw new Error(
      `Unexpected preview version: got ${userHeader.version}, expected ${expectedVersion}`,
    )
  }

  return {
    version: userHeader.version,
    downloadURL: userHeader.downloadURL,
    updateURL: userHeader.updateURL,
  }
}

export function collectChangesSinceStable({
  commitSha,
  cwd = processCwd(),
  runGit = defaultRunGit,
  maxCommits = MAX_CHANGELOG_COMMITS,
}) {
  if (!HEX_SHA_RE.test(commitSha))
    throw new Error(`Invalid commitSha: "${commitSha}"`)

  const tagsRaw = runGit(
    ['tag', '--merged', commitSha, '--list', 'v[0-9]*.[0-9]*.[0-9]*', '--sort=-v:refname'],
    cwd,
  )
  const previousStableTag = tagsRaw
    .split(/\r?\n/)
    .map(line => line.trim())
    .find(tag => STABLE_TAG_RE.test(tag))

  const logArgs = previousStableTag
    ? ['log', '--no-merges', '--format=%H%x1f%s', `${previousStableTag}..${commitSha}`]
    : ['log', '--no-merges', '-n', String(maxCommits), '--format=%H%x1f%s', commitSha]

  const logRaw = runGit(logArgs, cwd).trim()
  const allCommits = logRaw
    ? logRaw.split(/\r?\n/).flatMap((line) => {
        const sep = line.indexOf('\u001F')
        if (sep < 0)
          return []
        const sha = line.slice(0, sep).trim()
        const subject = line.slice(sep + 1).trim()
        if (!sha || !subject)
          return []
        return [{ sha, sha7: sha.slice(0, 7), subject }]
      })
    : []

  return {
    previousStableTag,
    commits: allCommits.slice(0, maxCommits),
    totalCommitCount: allCommits.length,
  }
}

export function formatPreviewReleaseTitle(version) {
  return `预览版 v${version}`
}

export function formatPreviewReleaseBody({
  version,
  commitSha,
  repoUrl,
  previousStableTag,
  commits = [],
  totalCommitCount = commits.length,
  runUrl,
}) {
  const baseRepoUrl = repoUrl.replace(/\/+$/, '')
  const sha7 = commitSha.slice(0, 7).toLowerCase()
  const previewInstallUrl = `${baseRepoUrl}/releases/download/${PREVIEW_TAG}/${USERSCRIPT_FILENAME}`
  const stableInstallUrl = `${baseRepoUrl}/releases/latest/download/${USERSCRIPT_FILENAME}`

  const lines = [
    `当前预览版本为 \`v${version}\`，对应提交 [\`${sha7}\`](${baseRepoUrl}/commit/${commitSha})。`,
    '',
    previousStableTag ? `## 自 ${previousStableTag} 以来的改动` : '## 最近改动',
    '',
  ]

  if (commits.length > 0) {
    for (const commit of commits)
      lines.push(`- ${commit.subject} ([\`${commit.sha7}\`](${baseRepoUrl}/commit/${commit.sha}))`)
    if (totalCommitCount > commits.length && previousStableTag) {
      lines.push(`- 其余 ${totalCommitCount - commits.length} 条提交请查看完整对比：[${previousStableTag}...${sha7}](${baseRepoUrl}/compare/${previousStableTag}...${sha7})`)
    }
    else if (previousStableTag) {
      lines.push('')
      lines.push(`完整提交对比：[${previousStableTag}...${sha7}](${baseRepoUrl}/compare/${previousStableTag}...${sha7})`)
    }
  }
  else if (previousStableTag) {
    lines.push(`- 当前代码与正式版 \`${previousStableTag}\` 一致，暂无新增提交。`)
  }
  else {
    lines.push('- 暂无可展示的提交记录。')
  }

  lines.push(
    '',
    '## 安装与自动更新',
    '',
    `- 一键安装：[安装 ${USERSCRIPT_FILENAME}](${previewInstallUrl})`,
    '- 与正式版同槽安装（`@name 115Master`），共享全部设置、缓存与密钥，不会出现双脚本冲突。',
    '- 安装后，脚本管理器将通过本预发布通道自动检查并追更 `main` 最新预览构建。',
    '',
    '## 退回正式版',
    '',
    `- 一键切回：[切回正式版 ${USERSCRIPT_FILENAME}](${stableInstallUrl})`,
    '- 也可在 115Master「设置 → 关于」中点击「切回正式版」。脚本管理器提示降级确认时选择覆盖安装即可，配置与数据不会丢失。',
  )

  if (runUrl) {
    lines.push('', `构建记录：[查看工作流运行](${runUrl})`)
  }

  return lines.join('\n')
}

export function isCommitBehindPreview({
  targetSha,
  cwd = processCwd(),
  runGit = defaultRunGit,
}) {
  let previewSha = ''
  try {
    previewSha = runGit(['rev-parse', '-q', '--verify', `refs/tags/${PREVIEW_TAG}^{commit}`], cwd).trim()
  }
  catch {
    return false
  }

  if (!previewSha || previewSha.toLowerCase() === targetSha.toLowerCase())
    return false

  try {
    runGit(['merge-base', '--is-ancestor', targetSha, previewSha], cwd)
    return true
  }
  catch {
    return false
  }
}

export async function planPreviewRelease({
  github,
  context,
  core,
  cwd = processCwd(),
  runGit = defaultRunGit,
}) {
  if (context.eventName === 'workflow_dispatch') {
    const targetSha = context.sha
    core.info(`Manual preview release dispatch for ${targetSha}.`)
    return { shouldPublish: true, targetSha }
  }

  const workflowRun = context.payload?.workflow_run
  if (!workflowRun) {
    core.info('No workflow_run payload found; skipping preview release.')
    return { shouldPublish: false, targetSha: '' }
  }

  if (workflowRun.event !== 'push' || workflowRun.head_branch !== 'main' || workflowRun.conclusion !== 'success') {
    core.info('Triggering CI run is not a successful push on main; skipping preview release.')
    return { shouldPublish: false, targetSha: '' }
  }

  const jobs = await github.paginate(github.rest.actions.listJobsForWorkflowRun, {
    ...context.repo,
    run_id: workflowRun.id,
    per_page: 100,
  })
  if (!shouldPublishFromCiJobs(jobs)) {
    core.info('CI Build job did not succeed (likely docs-only change); skipping preview release.')
    return { shouldPublish: false, targetSha: '' }
  }

  const targetSha = workflowRun.head_sha
  if (isCommitBehindPreview({ targetSha, cwd, runGit })) {
    core.info(`Commit ${targetSha} is behind existing ${PREVIEW_TAG} tag; skipping preview release.`)
    return { shouldPublish: false, targetSha: '' }
  }

  return { shouldPublish: true, targetSha }
}

async function ensurePreviewTag({ github, repo, commitSha }) {
  try {
    await github.rest.git.updateRef({
      ...repo,
      ref: `tags/${PREVIEW_TAG}`,
      sha: commitSha,
      force: true,
    })
  }
  catch (error) {
    if (error?.status !== 404 && error?.status !== 422)
      throw error
    await github.rest.git.createRef({
      ...repo,
      ref: `refs/tags/${PREVIEW_TAG}`,
      sha: commitSha,
    })
  }
}

async function findOrCreatePreviewRelease({ github, repo, commitSha, title, body }) {
  try {
    const response = await github.rest.repos.getReleaseByTag({
      ...repo,
      tag: PREVIEW_TAG,
    })
    return response.data
  }
  catch (error) {
    if (error?.status !== 404)
      throw error
  }

  const releases = await github.paginate(github.rest.repos.listReleases, {
    ...repo,
    per_page: 100,
  })
  const existing = releases.find(item => item.tag_name === PREVIEW_TAG)
  if (existing)
    return existing

  const created = await github.rest.repos.createRelease({
    ...repo,
    tag_name: PREVIEW_TAG,
    target_commitish: commitSha,
    name: title,
    body,
    prerelease: true,
    draft: true,
    make_latest: 'false',
  })
  return created.data
}

async function replaceReleaseAssetsInOrder({ github, repo, releaseId, orderedAssets }) {
  const existingAssets = await github.paginate(github.rest.repos.listReleaseAssets, {
    ...repo,
    release_id: releaseId,
    per_page: 100,
  })

  for (const asset of orderedAssets) {
    const stale = existingAssets.filter(item => item.name === asset.name)
    for (const item of stale) {
      await github.rest.repos.deleteReleaseAsset({
        ...repo,
        asset_id: item.id,
      })
    }

    await github.rest.repos.uploadReleaseAsset({
      ...repo,
      release_id: releaseId,
      name: asset.name,
      data: asset.data,
      headers: {
        'content-type': 'text/javascript; charset=utf-8',
      },
    })
  }
}

export async function publishPreviewRelease({
  github,
  context,
  core,
  commitSha,
  distDir = resolve(processCwd(), 'apps/monkey/dist'),
  cwd = processCwd(),
  runGit = defaultRunGit,
}) {
  const userScript = readFileSync(resolve(distDir, USERSCRIPT_FILENAME))
  const metaScript = readFileSync(resolve(distDir, META_FILENAME))
  const { version } = validatePreviewArtifacts({ userScript, metaScript })

  const repo = context.repo
  const repoUrl = `${context.serverUrl}/${repo.owner}/${repo.repo}`
  const runUrl = `${repoUrl}/actions/runs/${context.runId}`
  const changes = collectChangesSinceStable({ commitSha, cwd, runGit })
  const title = formatPreviewReleaseTitle(version)
  const body = formatPreviewReleaseBody({
    version,
    commitSha,
    repoUrl,
    previousStableTag: changes.previousStableTag,
    commits: changes.commits,
    totalCommitCount: changes.totalCommitCount,
    runUrl,
  })

  await ensurePreviewTag({ github, repo, commitSha })
  const release = await findOrCreatePreviewRelease({ github, repo, commitSha, title, body })

  // Upload .user.js before .meta.js so auto-updaters never see a newer meta before the matching script is live.
  await replaceReleaseAssetsInOrder({
    github,
    repo,
    releaseId: release.id,
    orderedAssets: [
      { name: USERSCRIPT_FILENAME, data: userScript },
      { name: META_FILENAME, data: metaScript },
    ],
  })

  const updated = await github.rest.repos.updateRelease({
    ...repo,
    release_id: release.id,
    tag_name: PREVIEW_TAG,
    target_commitish: commitSha,
    name: title,
    body,
    prerelease: true,
    draft: false,
    make_latest: 'false',
  })

  core.info(`Updated rolling preview release ${updated.data.html_url} to v${version} (${commitSha.slice(0, 7)}).`)
  return {
    version,
    releaseUrl: updated.data.html_url,
    title,
    body,
  }
}
