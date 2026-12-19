import { Buffer } from 'node:buffer'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { cwd as processCwd } from 'node:process'

export const PREVIEW_TAG = 'preview'
export const MAIN_REF = 'refs/heads/main'
export const USERSCRIPT_FILENAME = '115master.user.js'
export const META_FILENAME = '115master.meta.js'
export const MAX_CHANGELOG_COMMITS = 20

const USERSCRIPT_BLOCK_RE = /\/\/ ==UserScript==[\s\S]*?\/\/ ==\/UserScript==/
const STABLE_TAG_RE = /^v\d+\.\d+\.\d+$/
const CANARY_VERSION_RE = /^\d+\.\d+\.\d+-canary\.[1-9]\d*$/
const CANARY_IN_TEXT_RE = /\b(\d+\.\d+\.\d+-canary\.[1-9]\d*)\b/
const SEMVER_RE = /^(\d+)\.(\d+)\.(\d+)(?:-([\da-z.-]+))?$/i
const HEX_SHA_RE = /^[0-9a-f]{40}$/i
const TEMP_ASSET_RE = /^115master\.(?:user|meta)\.js\.(?:staging|backup)-.+$/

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

export async function evaluatePreviewGate({ github, context, core }) {
  if (context.eventName === 'workflow_dispatch') {
    if (context.ref !== MAIN_REF) {
      throw new Error(
        `Preview Release can only be manually dispatched from ${MAIN_REF} (got "${context.ref ?? ''}").`,
      )
    }
    const targetSha = context.sha
    if (!HEX_SHA_RE.test(targetSha ?? ''))
      throw new Error(`Invalid dispatch commit SHA: "${targetSha ?? ''}"`)
    core.info(`Manual preview release dispatch accepted on ${MAIN_REF} (${targetSha}).`)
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
  if (!HEX_SHA_RE.test(targetSha ?? ''))
    throw new Error(`Invalid workflow_run head_sha: "${targetSha ?? ''}"`)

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

export async function verifyPreviewCommitAncestry({
  github,
  repo,
  targetSha,
  eventName,
  core,
}) {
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

  const existingPreviewSha = await resolveRemoteTagCommitSha({ github, repo, tag: PREVIEW_TAG })
  if (!existingPreviewSha) {
    return { eligible: true, existingPreviewSha: null, relation: 'initial' }
  }

  if (existingPreviewSha.toLowerCase() === targetSha.toLowerCase()) {
    return { eligible: true, existingPreviewSha, relation: 'identical' }
  }

  const previewCompare = await github.rest.repos.compareCommitsWithBasehead({
    ...repo,
    basehead: `${existingPreviewSha}...${targetSha}`,
  })
  const previewStatus = previewCompare.data?.status
  if (previewStatus === 'ahead') {
    return { eligible: true, existingPreviewSha, relation: 'ahead' }
  }
  if (previewStatus === 'behind') {
    if (eventName === 'workflow_run') {
      core?.info(`Commit ${targetSha} is behind live ${PREVIEW_TAG} tag (${existingPreviewSha}); skipping stale run.`)
      return { eligible: false, existingPreviewSha, relation: 'behind', reason: 'behind_preview' }
    }
    throw new Error(
      `Refusing to roll ${PREVIEW_TAG} back from ${existingPreviewSha} to older commit ${targetSha}.`,
    )
  }

  throw new Error(
    `Refusing to publish commit ${targetSha}: diverged from live ${PREVIEW_TAG} tag ${existingPreviewSha} (compare status: ${previewStatus ?? 'unknown'}).`,
  )
}

export async function readPublishedPreviewVersion({ github, repo, release, assets }) {
  if (!release || release.draft)
    return undefined

  const candidates = []

  const metaAsset = assets.find(asset => asset.name === META_FILENAME)
  if (metaAsset) {
    const response = await github.rest.repos.getReleaseAsset({
      ...repo,
      asset_id: metaAsset.id,
      headers: { accept: 'application/octet-stream' },
    })
    const metaText = decodeBinaryPayload(response.data)
    const parsed = parsePreviewUserscriptHeader(metaText, META_FILENAME)
    candidates.push(parsed.version)
  }

  const titleMatch = CANARY_IN_TEXT_RE.exec(release.name ?? '')
  if (titleMatch)
    candidates.push(titleMatch[1])

  const bodyMatch = CANARY_IN_TEXT_RE.exec(release.body ?? '')
  if (bodyMatch)
    candidates.push(bodyMatch[1])

  if (candidates.length === 0)
    return undefined

  return candidates.reduce((highest, current) =>
    compareSemver(current, highest) > 0 ? current : highest,
  )
}

export function assertMonotonicPreviewVersion({
  targetVersion,
  publishedVersion,
  expectedVersion,
}) {
  if (!publishedVersion)
    return

  const cmp = compareSemver(targetVersion, publishedVersion)
  if (cmp < 0) {
    throw new Error(
      `Refusing to downgrade preview release from live v${publishedVersion} to older v${targetVersion}.`,
    )
  }
  if (cmp === 0) {
    if (expectedVersion && expectedVersion === targetVersion)
      return
    throw new Error(
      `Refusing to overwrite live preview release v${publishedVersion} with identical version v${targetVersion}; pass expectedVersion to repair explicitly.`,
    )
  }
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

async function bestEffort(core, label, fn) {
  try {
    await fn()
  }
  catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    core?.warning?.(`${label}: ${message}`)
  }
}

async function publishInitialPreviewRelease({
  github,
  repo,
  core,
  existingDraft,
  originalTagSha,
  commitSha,
  title,
  body,
  userScript,
  metaScript,
}) {
  let tagTouched = false
  let release = existingDraft
  const uploadedIds = []

  try {
    await ensurePreviewTag({ github, repo, commitSha })
    tagTouched = true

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

    const userAsset = await uploadVerifiedAsset({
      github,
      repo,
      releaseId: release.id,
      name: USERSCRIPT_FILENAME,
      data: userScript,
    })
    uploadedIds.push(userAsset.id)

    const metaAsset = await uploadVerifiedAsset({
      github,
      repo,
      releaseId: release.id,
      name: META_FILENAME,
      data: metaScript,
    })
    uploadedIds.push(metaAsset.id)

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
    return updated.data
  }
  catch (error) {
    for (const assetId of uploadedIds.reverse()) {
      await bestEffort(core, `Rollback delete draft asset ${assetId}`, () =>
        github.rest.repos.deleteReleaseAsset({ ...repo, asset_id: assetId }))
    }
    if (tagTouched && originalTagSha) {
      await bestEffort(core, `Rollback restore ${PREVIEW_TAG} tag`, () =>
        github.rest.git.updateRef({ ...repo, ref: `tags/${PREVIEW_TAG}`, sha: originalTagSha, force: true }))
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
  originalTagSha,
  commitSha,
  title,
  body,
  userScript,
  metaScript,
  nonce,
}) {
  const oldUserAsset = existingAssets.find(asset => asset.name === USERSCRIPT_FILENAME) ?? null
  const oldMetaAsset = existingAssets.find(asset => asset.name === META_FILENAME) ?? null

  // Clean up leftover staging assets, and only clean up leftover backup assets when their live counterpart exists.
  for (const asset of existingAssets) {
    if (!TEMP_ASSET_RE.test(asset.name))
      continue
    const isUserBackup = asset.name.startsWith(`${USERSCRIPT_FILENAME}.backup-`)
    const isMetaBackup = asset.name.startsWith(`${META_FILENAME}.backup-`)
    if ((isUserBackup && !oldUserAsset) || (isMetaBackup && !oldMetaAsset))
      continue
    await bestEffort(core, `Cleanup stale temp asset ${asset.name}`, () =>
      github.rest.repos.deleteReleaseAsset({ ...repo, asset_id: asset.id }))
  }
  const stagedUserName = `${USERSCRIPT_FILENAME}.staging-${nonce}`
  const stagedMetaName = `${META_FILENAME}.staging-${nonce}`
  const backupUserName = `${USERSCRIPT_FILENAME}.backup-${nonce}`
  const backupMetaName = `${META_FILENAME}.backup-${nonce}`

  let stagedUserAsset = null
  let stagedMetaAsset = null
  let oldUserBackedUp = false
  let userSwapped = false
  let oldMetaBackedUp = false
  let metaSwapped = false
  let tagMoved = false

  try {
    // Phase 1: Stage and verify both new assets without disturbing live downloads.
    stagedUserAsset = await uploadVerifiedAsset({
      github,
      repo,
      releaseId: release.id,
      name: stagedUserName,
      data: userScript,
    })
    stagedMetaAsset = await uploadVerifiedAsset({
      github,
      repo,
      releaseId: release.id,
      name: stagedMetaName,
      data: metaScript,
    })

    // Phase 2: Swap .user.js first, then .meta.js, keeping old assets as backups until commit succeeds.
    if (oldUserAsset) {
      await github.rest.repos.updateReleaseAsset({
        ...repo,
        asset_id: oldUserAsset.id,
        name: backupUserName,
      })
      oldUserBackedUp = true
    }
    await github.rest.repos.updateReleaseAsset({
      ...repo,
      asset_id: stagedUserAsset.id,
      name: USERSCRIPT_FILENAME,
    })
    userSwapped = true

    if (oldMetaAsset) {
      await github.rest.repos.updateReleaseAsset({
        ...repo,
        asset_id: oldMetaAsset.id,
        name: backupMetaName,
      })
      oldMetaBackedUp = true
    }
    await github.rest.repos.updateReleaseAsset({
      ...repo,
      asset_id: stagedMetaAsset.id,
      name: META_FILENAME,
    })
    metaSwapped = true

    // Phase 3: Advance preview tag and update release title/body only after both assets are live.
    await ensurePreviewTag({ github, repo, commitSha })
    tagMoved = true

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

    // Phase 4: Best-effort delete backup assets once the updated release is live.
    if (oldUserBackedUp && oldUserAsset) {
      await bestEffort(core, `Delete backup asset ${backupUserName}`, () =>
        github.rest.repos.deleteReleaseAsset({ ...repo, asset_id: oldUserAsset.id }))
    }
    if (oldMetaBackedUp && oldMetaAsset) {
      await bestEffort(core, `Delete backup asset ${backupMetaName}`, () =>
        github.rest.repos.deleteReleaseAsset({ ...repo, asset_id: oldMetaAsset.id }))
    }

    return updated.data
  }
  catch (error) {
    // Roll back in strict reverse order so live .user.js, .meta.js, and preview tag stay consistent.
    if (tagMoved && originalTagSha) {
      await bestEffort(core, `Rollback restore ${PREVIEW_TAG} tag`, () =>
        github.rest.git.updateRef({ ...repo, ref: `tags/${PREVIEW_TAG}`, sha: originalTagSha, force: true }))
    }
    if (metaSwapped && stagedMetaAsset) {
      await bestEffort(core, `Rollback unstage ${META_FILENAME}`, () =>
        github.rest.repos.updateReleaseAsset({ ...repo, asset_id: stagedMetaAsset.id, name: stagedMetaName }))
    }
    if (oldMetaBackedUp && oldMetaAsset) {
      await bestEffort(core, `Rollback restore ${META_FILENAME}`, () =>
        github.rest.repos.updateReleaseAsset({ ...repo, asset_id: oldMetaAsset.id, name: META_FILENAME }))
    }
    if (userSwapped && stagedUserAsset) {
      await bestEffort(core, `Rollback unstage ${USERSCRIPT_FILENAME}`, () =>
        github.rest.repos.updateReleaseAsset({ ...repo, asset_id: stagedUserAsset.id, name: stagedUserName }))
    }
    if (oldUserBackedUp && oldUserAsset) {
      await bestEffort(core, `Rollback restore ${USERSCRIPT_FILENAME}`, () =>
        github.rest.repos.updateReleaseAsset({ ...repo, asset_id: oldUserAsset.id, name: USERSCRIPT_FILENAME }))
    }
    if (stagedMetaAsset) {
      await bestEffort(core, `Rollback delete ${stagedMetaName}`, () =>
        github.rest.repos.deleteReleaseAsset({ ...repo, asset_id: stagedMetaAsset.id }))
    }
    if (stagedUserAsset) {
      await bestEffort(core, `Rollback delete ${stagedUserName}`, () =>
        github.rest.repos.deleteReleaseAsset({ ...repo, asset_id: stagedUserAsset.id }))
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
}) {
  const userScript = readFileSync(resolve(distDir, USERSCRIPT_FILENAME))
  const metaScript = readFileSync(resolve(distDir, META_FILENAME))
  const { version } = validatePreviewArtifacts({
    userScript,
    metaScript,
    expectedVersion: expectedVersion?.trim() || undefined,
  })

  const repo = context.repo
  const ancestry = await verifyPreviewCommitAncestry({
    github,
    repo,
    targetSha: commitSha,
    eventName: context.eventName,
    core,
  })
  if (!ancestry.eligible) {
    return {
      skipped: true,
      reason: ancestry.reason,
      version,
      releaseUrl: '',
    }
  }

  const existingRelease = await findExistingPreviewRelease({ github, repo })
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
  })
  assertMonotonicPreviewVersion({
    targetVersion: version,
    publishedVersion,
    expectedVersion: expectedVersion?.trim() || undefined,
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

  const updated = existingRelease && !existingRelease.draft
    ? await publishInPlacePreviewRelease({
        github,
        repo,
        core,
        release: existingRelease,
        existingAssets,
        originalTagSha: ancestry.existingPreviewSha,
        commitSha,
        title,
        body,
        userScript,
        metaScript,
        nonce,
      })
    : await publishInitialPreviewRelease({
        github,
        repo,
        core,
        existingDraft: existingRelease,
        originalTagSha: ancestry.existingPreviewSha,
        commitSha,
        title,
        body,
        userScript,
        metaScript,
      })

  core.info(`Updated rolling preview release ${updated.html_url} to v${version} (${commitSha.slice(0, 7)}).`)
  return {
    skipped: false,
    version,
    releaseUrl: updated.html_url,
    title,
    body,
  }
}
