import { Buffer } from 'node:buffer'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { argv, env } from 'node:process'

const scripts = {
  '115master': '115Master',
  '115master-magnet': '115Master Magnet Helper',
}
export const SCRIPT_FILES = Object.keys(scripts).flatMap(stem => [`${stem}.user.js`, `${stem}.meta.js`])
export const RELEASE_ROOT = 'https://github.com/cbingb666/115master/releases'

export function readArtifacts(dir, cdn = false) {
  return Object.fromEntries(SCRIPT_FILES.map(file => [
    file,
    readFileSync(join(dir, cdn && file.startsWith('115master.') ? 'cdn' : '', file)),
  ]))
}

/** Use the same checks on local builds and downloaded ZIPs. Never execute artifact code. */
export function verifyArtifacts(files, { base, marker = '', version, suffix, badge }) {
  for (const file of SCRIPT_FILES) {
    if (!files[file]?.length)
      throw new Error(`Missing or empty artifact: ${file}`)
  }
  let commonVersion = version
  for (const [stem, name] of Object.entries(scripts)) {
    const header = files[`${stem}.meta.js`].toString('utf8').trimEnd()
    const user = files[`${stem}.user.js`].toString('utf8')
    if (!header.startsWith('// ==UserScript==\n') || !header.endsWith('// ==/UserScript==')
      || header.indexOf('// ==/UserScript==') !== header.length - '// ==/UserScript=='.length
      || !user.startsWith(`${header}\n`) || !user.slice(header.length).trim()) {
      throw new Error(`${stem}: mismatched header or empty script`)
    }

    const fields = [...header.matchAll(/^\/\/[ \t]+@(\S+)[ \t]+(\S.*)$/gm)]
    function get(key) {
      const values = fields.filter(([, k]) => k === key)
      if (values.length !== 1)
        throw new Error(`${stem}: expected one @${key}`)
      return values[0][2].trim()
    }
    if (get('name') !== name || get('namespace') !== '115Master'
      || fields.some(([, key, value]) => key.startsWith('name:') && value.trim() !== name)) {
      throw new Error(`${stem}: unexpected script identity`)
    }
    commonVersion ??= get('version')
    if (get('version') !== commonVersion || (suffix && (!commonVersion.endsWith(suffix)
      || !/^\d+\.\d+\.\d+$/.test(commonVersion.slice(0, -suffix.length))))) {
      throw new Error(`${stem}: unexpected version`)
    }
    if (badge) {
      const icon = get('icon')
      const prefix = 'data:image/svg+xml;base64,'
      if (!icon.startsWith(prefix) || !Buffer.from(icon.slice(prefix.length), 'base64').toString().includes(`aria-label="${badge}"`))
        throw new Error(`${stem}: expected ${badge} icon`)
    }
    else if (get('icon') !== `data:image/svg+xml;base64,${readFileSync(new URL('../../apps/monkey/src/assets/logo.svg', import.meta.url), 'base64')}`) {
      throw new Error(`${stem}: expected stable icon`)
    }
    const description = get('description')
    if (marker ? !description.startsWith(`${marker} `) : /^\[(?:PR |Preview)/.test(description))
      throw new Error(`${stem}: unexpected channel or commit`)
    if (get('downloadURL') !== (base ? `${base}/${stem}.user.js` : 'none')
      || get('updateURL') !== (base ? `${base}/${stem}.meta.js` : 'none')) {
      throw new Error(`${stem}: unexpected download or update URL`)
    }
  }
  return commonVersion
}

export async function uploadVerifiedAsset({ github, repo, releaseId, name, data }) {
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
  const downloaded = await github.rest.repos.getReleaseAsset({
    ...repo,
    asset_id: asset.id,
    headers: { accept: 'application/octet-stream' },
  })
  if (!Buffer.from(downloaded.data).equals(data))
    throw new Error(`Uploaded asset "${name}" content mismatch`)
  return asset
}

if (import.meta.main) {
  const [, , channel, dir = 'apps/monkey/dist'] = argv
  const { version } = JSON.parse(readFileSync('apps/monkey/package.json', 'utf8'))
  const stable = { base: `${RELEASE_ROOT}/latest/download`, version }
  const pr = env.PR_BUILD_NUMBER
  const sha = env.PR_BUILD_SHA?.slice(0, 7)
  const expected = {
    stable,
    cdn: stable,
    pr: {
      badge: 'PR',
      base: env.PR_BUILD_PUBLIC_BASE_URL && `${env.PR_BUILD_PUBLIC_BASE_URL.replace(/\/+$/, '')}/pr/${pr}/${sha}`,
      marker: `[PR #${pr} · ${sha}]`,
      suffix: `-pr.${pr}.${env.PR_BUILD_RUN_NUMBER}`,
    },
    preview: {
      badge: 'PRE',
      base: `${RELEASE_ROOT}/download/preview`,
      marker: `[Preview · ${env.PREVIEW_BUILD_SHA?.slice(0, 7)}]`,
      version: env.PREVIEW_BUILD_VERSION || undefined,
      suffix: env.PREVIEW_BUILD_VERSION ? undefined : `-canary.${env.PREVIEW_BUILD_RUN_NUMBER}`,
    },
  }[channel]
  const checked = verifyArtifacts(readArtifacts(dir, channel === 'cdn'), expected)
  console.log(`Verified 115Master and 115Master Magnet Helper (${channel}, ${checked}): ${SCRIPT_FILES.join(', ')}`)
}
