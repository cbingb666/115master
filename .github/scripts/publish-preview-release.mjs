import { Buffer } from 'node:buffer'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { cwd as processCwd } from 'node:process'
import { setTimeout as delay } from 'node:timers/promises'

export const PREVIEW_TAG = 'preview'
export const MAIN_REF = 'refs/heads/main'
export const USERSCRIPT_FILENAME = '115master.user.js'
export const META_FILENAME = '115master.meta.js'
const MAX_CHANGELOG_COMMITS = 20
const CI_WORKFLOW_FILE = 'ci.yml'

const USERSCRIPT_BLOCK_RE = /\/\/ ==UserScript==[\s\S]*?\/\/ ==\/UserScript==/
const STABLE_TAG_RE = /^v\d+\.\d+\.\d+$/
const CANARY_VERSION_RE = /^\d+\.\d+\.\d+-canary\.[1-9]\d*$/
const TITLE_CANARY_RE = /(?:^|[\s(])v?(\d+\.\d+\.\d+-canary\.[1-9]\d*)(?:$|[\s)])/
const BODY_HEADER_CANARY_RE = /当前预览版本为\s*`v?(\d+\.\d+\.\d+-canary\.[1-9]\d*)`/
const SEMVER_RE = /^(\d+)\.(\d+)\.(\d+)(?:-([\da-z.-]+))?$/i
const HEX_SHA_RE = /^[0-9a-f]{40}$/i
const TEMP_ASSET_RE = /^115master\.(?:user|meta)\.js\.(?:staging|backup|rollback)-.+$/
const DEFAULT_RETRY_ATTEMPTS = 3
const DEFAULT_RETRY_DELAY_MS = 500

async function retryAsync(fn, {
  attempts = DEFAULT_RETRY_ATTEMPTS,
  delayMs = DEFAULT_RETRY_DELAY_MS,
  sleep = delay,
} = {}) {
  let lastError
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      return await fn()
    }
    catch (error) {
      lastError = error
      if (attempt < attempts && delayMs > 0)
        await sleep(delayMs * attempt)
    }
  }
  throw lastError
}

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

function decodeBinaryPayload(data) {
  if (typeof data === 'string')
    return data
  if (Buffer.isBuffer(data))
    return data.toString('utf8')
  if (data instanceof ArrayBuffer)
    return Buffer.from(data).toString('utf8')
  if (ArrayBuffer.isView(data))
    return Buffer.from(data.buffer, data.byteOffset, data.byteLength).toString('utf8')
  throw new Error('Unsupported release asset payload type')
}

export function compareSemver(left, right) {
  const parse = (raw) => {
    const match = SEMVER_RE.exec(String(raw ?? '').trim())
    if (!match)
      throw new Error(`Invalid SemVer: "${raw}"`)
    return {
      core: [Number(match[1]), Number(match[2]), Number(match[3])],
      pre: match[4] ? match[4].split('.') : [],
    }
  }

  const a = parse(left)
  const b = parse(right)
  for (let i = 0; i < 3; i++) {
    if (a.core[i] !== b.core[i])
      return a.core[i] - b.core[i]
  }

  if (a.pre.length === 0 && b.pre.length === 0)
    return 0
  if (a.pre.length === 0)
    return 1
  if (b.pre.length === 0)
    return -1

  for (let i = 0; i < Math.max(a.pre.length, b.pre.length); i++) {
    const segA = a.pre[i]
    const segB = b.pre[i]
    if (segA === segB)
      continue
    if (segA === undefined)
      return -1
    if (segB === undefined)
      return 1

    const numA = /^\d+$/.test(segA)
    const numB = /^\d+$/.test(segB)
    if (numA && numB)
      return Number(segA) - Number(segB)
    if (numA !== numB)
      return numA ? -1 : 1
    return segA < segB ? -1 : 1
  }
  return 0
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

export async function assertCommitOnMain({ github, repo, targetSha }) {
  if (!HEX_SHA_RE.test(targetSha ?? ''))
    throw new Error(`Invalid targetSha: "${targetSha ?? ''}"`)

  const mainCompare = await github.rest.repos.compareCommitsWithBasehead({
    ...repo,
    basehead: `${targetSha}...main`,
  })
  const mainStatus = mainCompare.data?.status
  if (mainStatus !== 'identical' && mainStatus !== 'ahead') {
    throw new Error(
      `Refusing to publish commit ${targetSha}: not an ancestor of main (compare status: ${mainStatus ?? 'unknown'}).`,
    )
  }
}

function isMainCiWorkflowRun(run, { targetSha, repositoryId }) {
  if (!run)
    return false
  if (run.head_sha?.toLowerCase() !== targetSha.toLowerCase())
    return false
  if (run.head_branch !== 'main')
    return false
  if (run.event !== 'push' && run.event !== 'workflow_dispatch')
    return false
  if (run.head_repository && repositoryId && run.head_repository.id !== repositoryId)
    return false
  return true
}

export async function evaluatePreviewGate({ github, context, core }) {
  if (context.eventName === 'workflow_dispatch') {
    if (context.ref !== MAIN_REF) {
      throw new Error(
        `Preview Release can only be manually dispatched from ${MAIN_REF} (got "${context.ref ?? ''}").`,
      )
    }
    const targetSha = context.sha
    await assertCommitOnMain({ github, repo: context.repo, targetSha })

    const runs = await github.paginate(github.rest.actions.listWorkflowRuns, {
      ...context.repo,
      workflow_id: CI_WORKFLOW_FILE,
      head_sha: targetSha,
      per_page: 100,
    })
    const repositoryId = context.payload?.repository?.id
    const mainRuns = runs.filter(run => isMainCiWorkflowRun(run, { targetSha, repositoryId }))
    if (mainRuns.length === 0) {
      throw new Error(
        `Refusing manual preview release for ${targetSha}: no CI workflow run found on main.`,
      )
    }

    const successfulRuns = mainRuns.filter(
      run => run.conclusion === 'success' && (!run.status || run.status === 'completed'),
    )
    if (successfulRuns.length === 0) {
      const latest = mainRuns[0]
      throw new Error(
        `Refusing manual preview release for ${targetSha}: no successful CI workflow run found on main (latest run #${latest.id ?? 'unknown'}: status=${latest.status ?? 'unknown'}, conclusion=${latest.conclusion ?? 'none'}).`,
      )
    }

    for (const run of successfulRuns) {
      const jobs = await github.paginate(github.rest.actions.listJobsForWorkflowRun, {
        ...context.repo,
        run_id: run.id,
        per_page: 100,
      })
      if (shouldPublishFromCiJobs(jobs)) {
        core.info(`Manual preview release dispatch accepted on ${MAIN_REF} (${targetSha}) via CI run #${run.id}.`)
        return { shouldPublish: true, targetSha }
      }
    }

    throw new Error(
      `Refusing manual preview release for ${targetSha}: CI workflow run succeeded on main, but required Build job did not succeed (likely docs-only change).`,
    )
  }

  const workflowRun = context.payload?.workflow_run
  if (!workflowRun) {
    core.info('No workflow_run payload found; skipping preview release.')
    return { shouldPublish: false, targetSha: '' }
  }

  if (
    workflowRun.event !== 'push'
    || workflowRun.head_branch !== 'main'
    || workflowRun.conclusion !== 'success'
    || (workflowRun.head_repository && context.payload?.repository
      && workflowRun.head_repository.id !== context.payload.repository.id)
  ) {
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
  await assertCommitOnMain({ github, repo: context.repo, targetSha })
  return { shouldPublish: true, targetSha }
}

async function resolveRemoteTagCommitSha({ github, repo, tag }) {
  let refData
  try {
    const response = await github.rest.git.getRef({
      ...repo,
      ref: `tags/${tag}`,
    })
    refData = response.data
  }
  catch (error) {
    if (error?.status === 404)
      return null
    throw error
  }

  let object = refData?.object
  let hops = 0
  while (object?.type === 'tag') {
    if (hops++ >= 5)
      throw new Error(`Tag ${tag} indirection exceeded limit`)
    const tagResp = await github.rest.git.getTag({
      ...repo,
      tag_sha: object.sha,
    })
    object = tagResp.data?.object
  }

  if (object?.type !== 'commit' || !HEX_SHA_RE.test(object.sha ?? ''))
    throw new Error(`Tag ${tag} does not point to a valid commit`)

  return object.sha
}

async function findExistingPreviewRelease({ github, repo }) {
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
  return releases.find(item => item.tag_name === PREVIEW_TAG) ?? null
}

export async function verifyPreviewCommitAncestry({
  github,
  repo,
  targetSha,
  eventName,
  core,
}) {
  await assertCommitOnMain({ github, repo, targetSha })

  const [existingPreviewSha, existingRelease] = await Promise.all([
    resolveRemoteTagCommitSha({ github, repo, tag: PREVIEW_TAG }),
    findExistingPreviewRelease({ github, repo }),
  ])

  if (!existingPreviewSha && existingRelease && !existingRelease.draft) {
    throw new Error(
      `Inconsistent remote state: published "${PREVIEW_TAG}" release (#${existingRelease.id}) exists, but refs/tags/${PREVIEW_TAG} is missing (404). Refusing to overwrite.`,
    )
  }

  if (!existingPreviewSha) {
    return {
      eligible: true,
      existingPreviewSha: null,
      existingRelease,
      relation: 'initial',
    }
  }

  if (existingPreviewSha.toLowerCase() === targetSha.toLowerCase()) {
    return {
      eligible: true,
      existingPreviewSha,
      existingRelease,
      relation: 'identical',
    }
  }

  const previewCompare = await github.rest.repos.compareCommitsWithBasehead({
    ...repo,
    basehead: `${existingPreviewSha}...${targetSha}`,
  })
  const previewStatus = previewCompare.data?.status
  if (previewStatus === 'ahead') {
    return {
      eligible: true,
      existingPreviewSha,
      existingRelease,
      relation: 'ahead',
    }
  }
  if (previewStatus === 'behind') {
    if (eventName === 'workflow_run') {
      core?.info(`Commit ${targetSha} is behind live ${PREVIEW_TAG} tag (${existingPreviewSha}); skipping stale run.`)
      return {
        eligible: false,
        existingPreviewSha,
        existingRelease,
        relation: 'behind',
        reason: 'behind_preview',
      }
    }
    throw new Error(
      `Refusing to roll ${PREVIEW_TAG} back from ${existingPreviewSha} to older commit ${targetSha}.`,
    )
  }

  throw new Error(
    `Refusing to publish commit ${targetSha}: diverged from live ${PREVIEW_TAG} tag ${existingPreviewSha} (compare status: ${previewStatus ?? 'unknown'}).`,
  )
}

export function extractVersionFromReleaseMetadata(release) {
  const candidates = []

  const titleMatch = TITLE_CANARY_RE.exec((release?.name ?? '').trim())
  if (titleMatch)
    candidates.push(titleMatch[1])

  const firstBodyLine = (release?.body ?? '')
    .split(/\r?\n/)
    .map(line => line.trim())
    .find(Boolean) ?? ''
  const bodyMatch = BODY_HEADER_CANARY_RE.exec(firstBodyLine)
  if (bodyMatch)
    candidates.push(bodyMatch[1])

  return candidates
}

export async function readPublishedPreviewVersion({ github, repo, release, assets, core }) {
  if (!release || release.draft)
    return undefined

  const candidates = extractVersionFromReleaseMetadata(release)

  const metaAsset = assets.find(asset => asset.name === META_FILENAME)
  if (metaAsset) {
    try {
      const response = await github.rest.repos.getReleaseAsset({
        ...repo,
        asset_id: metaAsset.id,
        headers: { accept: 'application/octet-stream' },
      })
      const metaText = decodeBinaryPayload(response.data)
      const parsed = parsePreviewUserscriptHeader(metaText, META_FILENAME)
      candidates.push(parsed.version)
    }
    catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      core?.warning?.(`Unable to read live ${META_FILENAME} version (falling back to other trusted release fields): ${message}`)
    }
  }

  if (candidates.length === 0) {
    throw new Error(
      `Unable to determine live published version from existing "${PREVIEW_TAG}" release (#${release.id}): neither ${META_FILENAME} nor trusted release title/header contains a valid canary version.`,
    )
  }

  return candidates.reduce((highest, current) =>
    compareSemver(current, highest) > 0 ? current : highest,
  )
}

export function assertExpectedRepairEligibility({
  expectedVersion,
  publishedVersion,
  ancestry,
  targetSha,
}) {
  const normalized = expectedVersion?.trim()
  if (!normalized)
    return undefined

  if (!CANARY_VERSION_RE.test(normalized)) {
    throw new Error(`Invalid expected_version: expected <next>-canary.<run_number>, got "${normalized}".`)
  }
  if (!ancestry.existingRelease || ancestry.existingRelease.draft || !ancestry.existingPreviewSha || !publishedVersion) {
    throw new Error(`expected_version repair requires an existing published "${PREVIEW_TAG}" release and tag.`)
  }
  if (ancestry.relation !== 'identical') {
    throw new Error(
      `expected_version repair requires target commit ${targetSha} to match live ${PREVIEW_TAG} tag ${ancestry.existingPreviewSha}.`,
    )
  }
  if (publishedVersion !== normalized) {
    throw new Error(
      `expected_version v${normalized} does not match live published preview version v${publishedVersion}.`,
    )
  }
  return normalized
}

export function assertMonotonicPreviewVersion({
  targetVersion,
  publishedVersion,
  expectedVersion,
  relation,
}) {
  if (!publishedVersion)
    return

  if (expectedVersion) {
    if (relation !== 'identical') {
      throw new Error(`expected_version repair is only allowed on the same commit as live ${PREVIEW_TAG} tag.`)
    }
    if (publishedVersion !== expectedVersion || targetVersion !== expectedVersion) {
      throw new Error(
        `expected_version v${expectedVersion} must match both live v${publishedVersion} and built v${targetVersion}.`,
      )
    }
    return
  }

  const cmp = compareSemver(targetVersion, publishedVersion)
  if (cmp < 0) {
    throw new Error(
      `Refusing to downgrade preview release from live v${publishedVersion} to older v${targetVersion}.`,
    )
  }
  if (cmp === 0) {
    throw new Error(
      `Refusing to overwrite live preview release v${publishedVersion} with identical version v${targetVersion}; pass expected_version on the same commit to repair explicitly.`,
    )
  }
}

export async function preflightPreviewRelease({
  github,
  repo,
  targetSha,
  eventName,
  expectedVersion,
  core,
}) {
  const ancestry = await verifyPreviewCommitAncestry({
    github,
    repo,
    targetSha,
    eventName,
    core,
  })
  if (!ancestry.eligible) {
    return {
      shouldContinue: false,
      buildVersion: '',
      reason: ancestry.reason,
      ancestry,
      existingAssets: [],
      publishedVersion: undefined,
    }
  }

  const existingRelease = ancestry.existingRelease
  const existingAssets = existingRelease && !existingRelease.draft
    ? await github.paginate(github.rest.repos.listReleaseAssets, {
        ...repo,
        release_id: existingRelease.id,
        per_page: 100,
      })
    : []

  const publishedVersion = await readPublishedPreviewVersion({
    github,
    repo,
    release: existingRelease,
    assets: existingAssets,
    core,
  })

  const repairVersion = assertExpectedRepairEligibility({
    expectedVersion,
    publishedVersion,
    ancestry,
    targetSha,
  })

  return {
    shouldContinue: true,
    buildVersion: repairVersion ?? '',
    ancestry,
    existingAssets,
    publishedVersion,
  }
}

async function uploadVerifiedAsset({ github, repo, releaseId, name, data }) {
  const response = await github.rest.repos.uploadReleaseAsset({
    ...repo,
    release_id: releaseId,
    name,
    data,
    headers: {
      'content-type': 'text/javascript; charset=utf-8',
    },
  })
  const asset = response?.data
  if (!asset?.id)
    throw new Error(`Failed to upload asset "${name}": missing asset id`)
  if (typeof asset.size === 'number' && asset.size !== data.byteLength) {
    throw new Error(
      `Uploaded asset "${name}" size mismatch: expected ${data.byteLength} bytes, got ${asset.size}`,
    )
  }
  if (asset.state && asset.state !== 'uploaded') {
    throw new Error(`Uploaded asset "${name}" in unexpected state: "${asset.state}"`)
  }
  return asset
}

async function recordBestEffort(core, errors, label, fn) {
  try {
    await fn()
    return true
  }
  catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    const entry = `${label}: ${message}`
    errors?.push(entry)
    core?.warning?.(entry)
    return false
  }
}

async function createInitialPreviewTag({ github, repo, commitSha, eventName, core }) {
  try {
    await github.rest.git.createRef({
      ...repo,
      ref: `refs/tags/${PREVIEW_TAG}`,
      sha: commitSha,
    })
  }
  catch (error) {
    if (error?.status !== 422)
      throw error
    const refreshed = await verifyPreviewCommitAncestry({
      github,
      repo,
      targetSha: commitSha,
      eventName,
      core,
    })
    const conflictError = new Error(
      `Concurrent creation detected for refs/tags/${PREVIEW_TAG} (live SHA: ${refreshed.existingPreviewSha ?? 'unknown'}, relation: ${refreshed.relation}). Re-run after inspecting remote state.`,
    )
    conflictError.name = 'ConcurrentTagCreationError'
    throw conflictError
  }
}

async function verifyConsistentLiveAssets({
  github,
  repo,
  releaseId,
  expectedUserAssetId,
  expectedMetaAssetId,
  expectedVersion,
  retryOptions,
}) {
  let assets
  try {
    assets = await retryAsync(() => github.paginate(github.rest.repos.listReleaseAssets, {
      ...repo,
      release_id: releaseId,
      per_page: 100,
    }), retryOptions)
  }
  catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return { ok: false, assets: null, reason: `unable to list release assets: ${message}` }
  }

  const userAsset = assets.find(asset => asset.name === USERSCRIPT_FILENAME) ?? null
  const metaAsset = assets.find(asset => asset.name === META_FILENAME) ?? null
  if (!userAsset || !metaAsset) {
    const missing = [!userAsset && USERSCRIPT_FILENAME, !metaAsset && META_FILENAME].filter(Boolean).join(', ')
    return { ok: false, assets, reason: `missing fixed asset(s): ${missing}` }
  }
  if (expectedUserAssetId && userAsset.id !== expectedUserAssetId) {
    return { ok: false, assets, reason: `${USERSCRIPT_FILENAME} id mismatch (got ${userAsset.id}, expected ${expectedUserAssetId})` }
  }
  if (expectedMetaAssetId && metaAsset.id !== expectedMetaAssetId) {
    return { ok: false, assets, reason: `${META_FILENAME} id mismatch (got ${metaAsset.id}, expected ${expectedMetaAssetId})` }
  }

  try {
    const [userResp, metaResp] = await Promise.all([
      retryAsync(() => github.rest.repos.getReleaseAsset({
        ...repo,
        asset_id: userAsset.id,
        headers: { accept: 'application/octet-stream' },
      }), retryOptions),
      retryAsync(() => github.rest.repos.getReleaseAsset({
        ...repo,
        asset_id: metaAsset.id,
        headers: { accept: 'application/octet-stream' },
      }), retryOptions),
    ])
    const userVersion = parsePreviewUserscriptHeader(decodeBinaryPayload(userResp.data), USERSCRIPT_FILENAME).version
    const metaVersion = parsePreviewUserscriptHeader(decodeBinaryPayload(metaResp.data), META_FILENAME).version
    if (userVersion !== metaVersion) {
      return { ok: false, assets, reason: `fixed asset version mismatch (${userVersion} vs ${metaVersion})` }
    }
    if (expectedVersion && userVersion !== expectedVersion) {
      return { ok: false, assets, reason: `fixed asset version v${userVersion} does not match expected v${expectedVersion}` }
    }
    return { ok: true, assets, userAsset, metaAsset, version: userVersion }
  }
  catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return { ok: false, assets, reason: `unable to verify fixed asset headers: ${message}` }
  }
}

async function cleanupAssetsIfLiveVerified({
  github,
  repo,
  releaseId,
  core,
  errors,
  expectedUserAssetId,
  expectedMetaAssetId,
  expectedVersion,
  selectDeletable,
  retryOptions,
}) {
  const verification = await verifyConsistentLiveAssets({
    github,
    repo,
    releaseId,
    expectedUserAssetId,
    expectedMetaAssetId,
    expectedVersion,
    retryOptions,
  })
  if (!verification.ok) {
    const notice = `live asset verification incomplete (${verification.reason}); preserving recoverable backup/rollback assets`
    errors?.push(notice)
    core?.warning?.(notice)
    return verification
  }

  for (const asset of selectDeletable(verification.assets)) {
    await recordBestEffort(core, errors, `delete temp asset ${asset.name}`, () =>
      retryAsync(() => github.rest.repos.deleteReleaseAsset({ ...repo, asset_id: asset.id }), retryOptions))
  }
  return verification
}

async function deleteCreatedTagSafely({ github, repo, expectedSha, retryOptions }) {
  const attempts = retryOptions?.attempts ?? DEFAULT_RETRY_ATTEMPTS
  const delayMs = retryOptions?.delayMs ?? DEFAULT_RETRY_DELAY_MS
  const sleep = retryOptions?.sleep ?? delay

  let lastError
  for (let attempt = 1; attempt <= attempts; attempt++) {
    if (attempt > 1) {
      let currentSha
      try {
        currentSha = await resolveRemoteTagCommitSha({ github, repo, tag: PREVIEW_TAG })
      }
      catch {
        throw lastError
      }
      if (!currentSha)
        return
      if (currentSha.toLowerCase() !== expectedSha.toLowerCase()) {
        throw new Error(
          `Aborted ${PREVIEW_TAG} tag deletion retry: tag now points to ${currentSha} instead of ${expectedSha}`,
          { cause: lastError },
        )
      }
    }

    try {
      await github.rest.git.deleteRef({ ...repo, ref: `tags/${PREVIEW_TAG}` })
      return
    }
    catch (error) {
      if (error?.status === 404 || error?.status === 422)
        return
      lastError = error
      if (attempt < attempts && delayMs > 0)
        await sleep(delayMs * attempt)
    }
  }
  throw lastError
}

async function publishInitialPreviewRelease({
  github,
  repo,
  core,
  existingDraft,
  originalTagSha,
  commitSha,
  eventName,
  title,
  body,
  userScript,
  metaScript,
  retryOptions,
}) {
  let release = existingDraft
  let createdTagThisRun = false

  if (originalTagSha) {
    await github.rest.git.updateRef({
      ...repo,
      ref: `tags/${PREVIEW_TAG}`,
      sha: commitSha,
      force: true,
    })
  }
  else {
    await createInitialPreviewTag({ github, repo, commitSha, eventName, core })
    createdTagThisRun = true
  }

  try {
    if (!release) {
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
      release = created.data
    }
    else {
      const staleAssets = await github.paginate(github.rest.repos.listReleaseAssets, {
        ...repo,
        release_id: release.id,
        per_page: 100,
      })
      for (const stale of staleAssets) {
        await github.rest.repos.deleteReleaseAsset({ ...repo, asset_id: stale.id })
      }
    }

    await uploadVerifiedAsset({
      github,
      repo,
      releaseId: release.id,
      name: USERSCRIPT_FILENAME,
      data: userScript,
    })

    await uploadVerifiedAsset({
      github,
      repo,
      releaseId: release.id,
      name: META_FILENAME,
      data: metaScript,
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
    return { release: updated.data, cleanupWarning: '' }
  }
  catch (error) {
    const rollbackErrors = []
    let liveRelease = null
    let liveAssets = []
    let liveReleaseState = 'unknown'
    let liveTagSha = null
    let liveTagKnown = false

    try {
      if (release?.id) {
        const fetched = await retryAsync(() => github.rest.repos.getRelease({
          ...repo,
          release_id: release.id,
        }), retryOptions)
        liveRelease = fetched.data
        liveReleaseState = liveRelease.draft ? 'draft' : 'published'
        liveAssets = await retryAsync(() => github.paginate(github.rest.repos.listReleaseAssets, {
          ...repo,
          release_id: release.id,
          per_page: 100,
        }), retryOptions)
      }
      else {
        const found = await retryAsync(() => findExistingPreviewRelease({ github, repo }), retryOptions)
        if (found) {
          liveRelease = found
          liveReleaseState = found.draft ? 'draft' : 'published'
          liveAssets = await retryAsync(() => github.paginate(github.rest.repos.listReleaseAssets, {
            ...repo,
            release_id: found.id,
            per_page: 100,
          }), retryOptions)
        }
        else {
          liveReleaseState = 'absent'
        }
      }
    }
    catch (inspectError) {
      const message = inspectError instanceof Error ? inspectError.message : String(inspectError)
      rollbackErrors.push(`inspect initial release: ${message}`)
      core?.warning?.(`inspect initial release: ${message}`)
    }

    try {
      liveTagSha = await retryAsync(() => resolveRemoteTagCommitSha({
        github,
        repo,
        tag: PREVIEW_TAG,
      }), retryOptions)
      liveTagKnown = true
    }
    catch (inspectError) {
      const message = inspectError instanceof Error ? inspectError.message : String(inspectError)
      rollbackErrors.push(`inspect ${PREVIEW_TAG} tag: ${message}`)
      core?.warning?.(`inspect ${PREVIEW_TAG} tag: ${message}`)
    }

    const hasLiveUser = liveAssets.some(asset => asset.name === USERSCRIPT_FILENAME)
    const hasLiveMeta = liveAssets.some(asset => asset.name === META_FILENAME)
    if (
      liveReleaseState === 'published'
      && hasLiveUser
      && hasLiveMeta
      && liveTagKnown
      && liveTagSha?.toLowerCase() === commitSha.toLowerCase()
    ) {
      core?.warning?.(
        `Initial preview release #${liveRelease.id} already published remotely despite transport error; preserving live release and assets.`,
      )
      return { release: liveRelease, cleanupWarning: '' }
    }

    if (liveReleaseState === 'unknown' || !liveTagKnown) {
      const notice = 'initial publish rollback skipped because remote release or tag state could not be confirmed; preserving tag and release'
      rollbackErrors.push(notice)
      core?.warning?.(notice)
      const baseMessage = error instanceof Error ? error.message : String(error)
      throw new Error(`${baseMessage} (rollback diagnostics: ${rollbackErrors.join('; ')})`, { cause: error })
    }

    if (liveReleaseState === 'published') {
      const notice = 'initial release is already published remotely; preserving tag and release without deleting assets'
      rollbackErrors.push(notice)
      core?.warning?.(notice)
      const baseMessage = error instanceof Error ? error.message : String(error)
      throw new Error(`${baseMessage} (rollback diagnostics: ${rollbackErrors.join('; ')})`, { cause: error })
    }

    if (liveReleaseState === 'draft') {
      for (const asset of liveAssets) {
        if (asset.name === USERSCRIPT_FILENAME || asset.name === META_FILENAME) {
          await recordBestEffort(core, rollbackErrors, `delete draft asset ${asset.name}`, () =>
            retryAsync(() => github.rest.repos.deleteReleaseAsset({ ...repo, asset_id: asset.id }), retryOptions))
        }
      }
    }

    if (originalTagSha && liveTagSha && liveTagSha.toLowerCase() !== originalTagSha.toLowerCase()) {
      await recordBestEffort(core, rollbackErrors, `restore ${PREVIEW_TAG} tag`, () =>
        retryAsync(() => github.rest.git.updateRef({
          ...repo,
          ref: `tags/${PREVIEW_TAG}`,
          sha: originalTagSha,
          force: true,
        }), retryOptions))
    }
    else if (
      createdTagThisRun
      && (liveReleaseState === 'draft' || liveReleaseState === 'absent')
      && liveTagSha?.toLowerCase() === commitSha.toLowerCase()
    ) {
      await recordBestEffort(core, rollbackErrors, `delete newly created ${PREVIEW_TAG} tag`, () =>
        deleteCreatedTagSafely({ github, repo, expectedSha: commitSha, retryOptions }))
    }

    if (rollbackErrors.length > 0) {
      const baseMessage = error instanceof Error ? error.message : String(error)
      throw new Error(`${baseMessage} (rollback diagnostics: ${rollbackErrors.join('; ')})`, { cause: error })
    }
    throw error
  }
}

async function publishInPlacePreviewRelease({
  github,
  repo,
  core,
  release,
  existingAssets,
  publishedVersion,
  originalTagSha,
  commitSha,
  version,
  title,
  body,
  userScript,
  metaScript,
  nonce,
  retryOptions,
}) {
  const oldUserAsset = existingAssets.find(asset => asset.name === USERSCRIPT_FILENAME) ?? null
  const oldMetaAsset = existingAssets.find(asset => asset.name === META_FILENAME) ?? null
  const oldUserAssetId = oldUserAsset?.id ?? null
  const oldMetaAssetId = oldMetaAsset?.id ?? null
  const previousTitle = release.name ?? ''

  if (existingAssets.some(asset => TEMP_ASSET_RE.test(asset.name))) {
    await cleanupAssetsIfLiveVerified({
      github,
      repo,
      releaseId: release.id,
      core,
      errors: null,
      expectedUserAssetId: oldUserAssetId,
      expectedMetaAssetId: oldMetaAssetId,
      expectedVersion: publishedVersion,
      selectDeletable: assets => assets.filter(asset => TEMP_ASSET_RE.test(asset.name)),
      retryOptions,
    })
  }

  const stagedUserName = `${USERSCRIPT_FILENAME}.staging-${nonce}`
  const stagedMetaName = `${META_FILENAME}.staging-${nonce}`
  const backupUserName = `${USERSCRIPT_FILENAME}.backup-${nonce}`
  const backupMetaName = `${META_FILENAME}.backup-${nonce}`
  const rollbackUserName = `${USERSCRIPT_FILENAME}.rollback-${nonce}`
  const rollbackMetaName = `${META_FILENAME}.rollback-${nonce}`

  let stagedUserAssetId = null
  let stagedMetaAssetId = null
  let enteredUpdateRelease = false

  try {
    const stagedUserAsset = await uploadVerifiedAsset({
      github,
      repo,
      releaseId: release.id,
      name: stagedUserName,
      data: userScript,
    })
    stagedUserAssetId = stagedUserAsset.id

    const stagedMetaAsset = await uploadVerifiedAsset({
      github,
      repo,
      releaseId: release.id,
      name: stagedMetaName,
      data: metaScript,
    })
    stagedMetaAssetId = stagedMetaAsset.id

    if (oldUserAssetId) {
      await github.rest.repos.updateReleaseAsset({
        ...repo,
        asset_id: oldUserAssetId,
        name: backupUserName,
      })
    }
    await github.rest.repos.updateReleaseAsset({
      ...repo,
      asset_id: stagedUserAsset.id,
      name: USERSCRIPT_FILENAME,
    })

    if (oldMetaAssetId) {
      await github.rest.repos.updateReleaseAsset({
        ...repo,
        asset_id: oldMetaAssetId,
        name: backupMetaName,
      })
    }
    await github.rest.repos.updateReleaseAsset({
      ...repo,
      asset_id: stagedMetaAsset.id,
      name: META_FILENAME,
    })

    await github.rest.git.updateRef({
      ...repo,
      ref: `tags/${PREVIEW_TAG}`,
      sha: commitSha,
      force: true,
    })

    enteredUpdateRelease = true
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

    const cleanupErrors = []
    if (oldUserAssetId || oldMetaAssetId) {
      await cleanupAssetsIfLiveVerified({
        github,
        repo,
        releaseId: release.id,
        core,
        errors: cleanupErrors,
        expectedUserAssetId: stagedUserAssetId,
        expectedMetaAssetId: stagedMetaAssetId,
        expectedVersion: version,
        selectDeletable: assets => assets.filter(asset => asset.id === oldUserAssetId || asset.id === oldMetaAssetId),
        retryOptions,
      })
    }

    return {
      release: updated.data,
      cleanupWarning: cleanupErrors.join('; '),
    }
  }
  catch (error) {
    const rollbackErrors = []
    let liveRelease = null
    let liveAssets = []
    let releaseAndAssetsReadOk = false
    let liveTagSha = null
    let tagReadOk = false

    try {
      const fetched = await retryAsync(() => github.rest.repos.getRelease({
        ...repo,
        release_id: release.id,
      }), retryOptions)
      liveRelease = fetched.data
      liveAssets = await retryAsync(() => github.paginate(github.rest.repos.listReleaseAssets, {
        ...repo,
        release_id: release.id,
        per_page: 100,
      }), retryOptions)
      releaseAndAssetsReadOk = true
    }
    catch (inspectError) {
      const message = inspectError instanceof Error ? inspectError.message : String(inspectError)
      rollbackErrors.push(`inspect live release: ${message}`)
      core?.warning?.(`inspect live release: ${message}`)
    }

    try {
      liveTagSha = await retryAsync(() => resolveRemoteTagCommitSha({
        github,
        repo,
        tag: PREVIEW_TAG,
      }), retryOptions)
      tagReadOk = true
    }
    catch (inspectError) {
      const message = inspectError instanceof Error ? inspectError.message : String(inspectError)
      rollbackErrors.push(`inspect ${PREVIEW_TAG} tag: ${message}`)
      core?.warning?.(`inspect ${PREVIEW_TAG} tag: ${message}`)
    }

    if (!releaseAndAssetsReadOk || !tagReadOk) {
      const notice = 'rollback aborted because remote release, assets, or tag state could not be confirmed; preserving current remote state'
      rollbackErrors.push(notice)
      core?.warning?.(notice)
      const baseMessage = error instanceof Error ? error.message : String(error)
      throw new Error(`${baseMessage} (rollback diagnostics: ${rollbackErrors.join('; ')})`, { cause: error })
    }

    const liveUserSlot = liveAssets.find(asset => asset.name === USERSCRIPT_FILENAME) ?? null
    const liveMetaSlot = liveAssets.find(asset => asset.name === META_FILENAME) ?? null

    const candidateCommitted = Boolean(
      enteredUpdateRelease
      && liveRelease
      && !liveRelease.draft
      && liveRelease.name === title
      && liveRelease.target_commitish === commitSha
      && liveTagSha?.toLowerCase() === commitSha.toLowerCase()
      && liveUserSlot && liveUserSlot.id !== oldUserAssetId
      && liveMetaSlot && liveMetaSlot.id !== oldMetaAssetId
      && (!stagedUserAssetId || liveUserSlot.id === stagedUserAssetId)
      && (!stagedMetaAssetId || liveMetaSlot.id === stagedMetaAssetId),
    )

    if (candidateCommitted) {
      const committedCleanupErrors = []
      const committedVerification = await cleanupAssetsIfLiveVerified({
        github,
        repo,
        releaseId: release.id,
        core,
        errors: committedCleanupErrors,
        expectedUserAssetId: stagedUserAssetId,
        expectedMetaAssetId: stagedMetaAssetId,
        expectedVersion: version,
        selectDeletable: assets => assets.filter(asset => asset.id === oldUserAssetId || asset.id === oldMetaAssetId),
        retryOptions,
      })
      if (committedVerification.ok) {
        core?.warning?.(
          `In-place preview release #${liveRelease.id} already committed remotely despite transport error; preserving live release and cleaning backups.`,
        )
        return {
          release: liveRelease,
          cleanupWarning: committedCleanupErrors.join('; '),
        }
      }
      const notice = `commit verification failed (${committedVerification.reason}); preserving backups and refusing to treat as committed`
      rollbackErrors.push(notice)
      core?.warning?.(notice)
      const baseMessage = error instanceof Error ? error.message : String(error)
      throw new Error(`${baseMessage} (rollback diagnostics: ${rollbackErrors.join('; ')})`, { cause: error })
    }

    if (previousTitle !== title && liveRelease && liveRelease.name === title) {
      const notice = 'release metadata already reflects the new version while assets/tag are inconsistent; refusing forced rollback to avoid title/asset split'
      rollbackErrors.push(notice)
      core?.warning?.(notice)
      const baseMessage = error instanceof Error ? error.message : String(error)
      throw new Error(`${baseMessage} (rollback diagnostics: ${rollbackErrors.join('; ')})`, { cause: error })
    }

    const liveOldMeta = oldMetaAssetId ? liveAssets.find(asset => asset.id === oldMetaAssetId) ?? null : null
    if (liveOldMeta && liveOldMeta.name !== META_FILENAME) {
      if (liveMetaSlot && liveMetaSlot.id !== liveOldMeta.id) {
        await recordBestEffort(core, rollbackErrors, `unstage ${META_FILENAME}`, () =>
          retryAsync(() => github.rest.repos.updateReleaseAsset({
            ...repo,
            asset_id: liveMetaSlot.id,
            name: rollbackMetaName,
          }), retryOptions))
      }
      await recordBestEffort(core, rollbackErrors, `restore ${META_FILENAME}`, () =>
        retryAsync(() => github.rest.repos.updateReleaseAsset({
          ...repo,
          asset_id: liveOldMeta.id,
          name: META_FILENAME,
        }), retryOptions))
    }

    const liveOldUser = oldUserAssetId ? liveAssets.find(asset => asset.id === oldUserAssetId) ?? null : null
    if (liveOldUser && liveOldUser.name !== USERSCRIPT_FILENAME) {
      if (liveUserSlot && liveUserSlot.id !== liveOldUser.id) {
        await recordBestEffort(core, rollbackErrors, `unstage ${USERSCRIPT_FILENAME}`, () =>
          retryAsync(() => github.rest.repos.updateReleaseAsset({
            ...repo,
            asset_id: liveUserSlot.id,
            name: rollbackUserName,
          }), retryOptions))
      }
      await recordBestEffort(core, rollbackErrors, `restore ${USERSCRIPT_FILENAME}`, () =>
        retryAsync(() => github.rest.repos.updateReleaseAsset({
          ...repo,
          asset_id: liveOldUser.id,
          name: USERSCRIPT_FILENAME,
        }), retryOptions))
    }

    await cleanupAssetsIfLiveVerified({
      github,
      repo,
      releaseId: release.id,
      core,
      errors: rollbackErrors,
      expectedUserAssetId: oldUserAssetId,
      expectedMetaAssetId: oldMetaAssetId,
      expectedVersion: publishedVersion,
      selectDeletable: assets => assets.filter(asset =>
        asset.id !== oldUserAssetId
        && asset.id !== oldMetaAssetId
        && (
          asset.name === stagedUserName
          || asset.name === stagedMetaName
          || asset.name === rollbackUserName
          || asset.name === rollbackMetaName
        ),
      ),
      retryOptions,
    })

    if (originalTagSha && liveTagSha?.toLowerCase() !== originalTagSha.toLowerCase()) {
      await recordBestEffort(core, rollbackErrors, `restore ${PREVIEW_TAG} tag`, () =>
        retryAsync(() => github.rest.git.updateRef({
          ...repo,
          ref: `tags/${PREVIEW_TAG}`,
          sha: originalTagSha,
          force: true,
        }), retryOptions))
    }

    if (rollbackErrors.length > 0) {
      const baseMessage = error instanceof Error ? error.message : String(error)
      throw new Error(`${baseMessage} (rollback diagnostics: ${rollbackErrors.join('; ')})`, { cause: error })
    }
    throw error
  }
}

export async function publishPreviewRelease({
  github,
  context,
  core,
  commitSha,
  expectedVersion,
  distDir = resolve(processCwd(), 'apps/monkey/dist'),
  cwd = processCwd(),
  runGit = defaultRunGit,
  nonce = `${context.runId ?? 'local'}-${Date.now()}`,
  retryOptions,
}) {
  const normalizedExpected = expectedVersion?.trim() || undefined
  const userScript = readFileSync(resolve(distDir, USERSCRIPT_FILENAME))
  const metaScript = readFileSync(resolve(distDir, META_FILENAME))
  const { version } = validatePreviewArtifacts({
    userScript,
    metaScript,
    expectedVersion: normalizedExpected,
  })

  const repo = context.repo
  const preflight = await preflightPreviewRelease({
    github,
    repo,
    targetSha: commitSha,
    eventName: context.eventName,
    expectedVersion: normalizedExpected,
    core,
  })
  if (!preflight.shouldContinue) {
    return {
      skipped: true,
      reason: preflight.reason,
      version,
      releaseUrl: '',
      cleanupWarning: '',
    }
  }

  assertMonotonicPreviewVersion({
    targetVersion: version,
    publishedVersion: preflight.publishedVersion,
    expectedVersion: normalizedExpected,
    relation: preflight.ancestry.relation,
  })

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

  const existingRelease = preflight.ancestry.existingRelease
  const published = existingRelease && !existingRelease.draft
    ? await publishInPlacePreviewRelease({
        github,
        repo,
        core,
        release: existingRelease,
        existingAssets: preflight.existingAssets,
        publishedVersion: preflight.publishedVersion,
        originalTagSha: preflight.ancestry.existingPreviewSha,
        commitSha,
        version,
        title,
        body,
        userScript,
        metaScript,
        nonce,
        retryOptions,
      })
    : await publishInitialPreviewRelease({
        github,
        repo,
        core,
        existingDraft: existingRelease,
        originalTagSha: preflight.ancestry.existingPreviewSha,
        commitSha,
        eventName: context.eventName,
        title,
        body,
        userScript,
        metaScript,
        retryOptions,
      })

  core.info(`Updated rolling preview release ${published.release.html_url} to v${version} (${commitSha.slice(0, 7)}).`)
  return {
    skipped: false,
    version,
    releaseUrl: published.release.html_url,
    title,
    body,
    cleanupWarning: published.cleanupWarning,
  }
}
