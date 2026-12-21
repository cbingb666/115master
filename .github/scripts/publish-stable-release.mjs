import { readArtifacts, RELEASE_ROOT, SCRIPT_FILES, uploadVerifiedAsset, verifyArtifacts } from './userscript-artifacts.mjs'

export async function publishStableRelease({ github, repo, version, notes, files = readArtifacts('apps/monkey/dist', true) }) {
  if (!/^\d+\.\d+\.\d+$/.test(version))
    throw new Error('Invalid stable version')
  verifyArtifacts(files, { version, base: `${RELEASE_ROOT}/latest/download` })
  const tag = `v${version}`
  const repos = github.rest.repos
  const { data: draft } = await repos.createRelease({
    ...repo,
    tag_name: tag,
    name: tag,
    body: notes,
    draft: true,
    prerelease: false,
  })
  if (!draft.id || !draft.draft || draft.tag_name !== tag)
    throw new Error('Unexpected release draft')
  const target = { ...repo, release_id: draft.id }
  try {
    for (const name of SCRIPT_FILES)
      await uploadVerifiedAsset({ github, repo, releaseId: draft.id, name, data: files[name] })
    const { data } = await repos.updateRelease({ ...target, tag_name: tag, draft: false, prerelease: false })
    if (data.draft || data.tag_name !== tag || data.prerelease)
      throw new Error('Release was not published as stable')
  }
  catch (error) {
    /** A publish may have succeeded despite a transport error. Never remove a live release or a tag. */
    const { data } = await repos.getRelease(target)
    if (data.id === draft.id && data.draft && data.tag_name === tag)
      await repos.deleteRelease(target)
    throw error
  }
}
