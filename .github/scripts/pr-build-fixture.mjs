import { Buffer } from 'node:buffer'
import { crc32, deflateRawSync } from 'node:zlib'

export const sha = 'a'.repeat(40)
export const merge = 'b'.repeat(40)
export const merge7 = merge.slice(0, 7)
export const validUserscript = [
  '// ==UserScript==',
  '// @name         115Master',
  '// @namespace    115Master',
  '// @version      2.2.1-pr.404.7',
  '// @icon         data:image/svg+xml;base64,PHN2ZyBhcmlhLWxhYmVsPSJQUiI+PC9zdmc+',
  `// @description  [PR #404 · ${merge7}] Test`,
  `// @downloadURL  https://pr-builds.example.com/pr/404/${merge7}/115master.user.js`,
  `// @updateURL    https://pr-builds.example.com/pr/404/${merge7}/115master.meta.js`,
  '// ==/UserScript==',
  'console.log("115Master")',
].join('\n')

export const defaultR2Env = {
  R2_ACCESS_KEY_ID: 'fixture-access-key',
  R2_SECRET_ACCESS_KEY: 'fixture-secret-key',
  R2_ENDPOINT: 'https://account.r2.cloudflarestorage.com',
  R2_BUCKET: '115master-pr-builds',
  R2_PUBLIC_BASE_URL: 'https://pr-builds.example.com',
}

export function createZip(entries) {
  const localParts = []
  const centralParts = []
  let offset = 0

  for (const entry of entries) {
    const raw = Buffer.isBuffer(entry.content) ? entry.content : Buffer.from(entry.content, 'utf8')
    const compressed = deflateRawSync(raw)
    const checksum = crc32(raw)
    const nameBuf = Buffer.from(entry.name, 'utf8')

    const lfh = Buffer.alloc(30)
    lfh.writeUInt32LE(0x04034B50, 0)
    lfh.writeUInt16LE(20, 4)
    lfh.writeUInt16LE(0x0008, 6)
    lfh.writeUInt16LE(8, 8)
    lfh.writeUInt16LE(nameBuf.length, 26)
    lfh.writeUInt16LE(0, 28)

    const descriptor = Buffer.alloc(16)
    descriptor.writeUInt32LE(0x08074B50, 0)
    descriptor.writeUInt32LE(checksum, 4)
    descriptor.writeUInt32LE(compressed.length, 8)
    descriptor.writeUInt32LE(raw.length, 12)

    localParts.push(lfh, nameBuf, compressed, descriptor)

    const cd = Buffer.alloc(46)
    cd.writeUInt32LE(0x02014B50, 0)
    cd.writeUInt16LE(20, 4)
    cd.writeUInt16LE(20, 6)
    cd.writeUInt16LE(0x0008, 8)
    cd.writeUInt16LE(8, 10)
    cd.writeUInt32LE(checksum, 16)
    cd.writeUInt32LE(compressed.length, 20)
    cd.writeUInt32LE(raw.length, 24)
    cd.writeUInt16LE(nameBuf.length, 28)
    cd.writeUInt32LE(offset, 42)

    centralParts.push(cd, nameBuf)
    offset += lfh.length + nameBuf.length + compressed.length + descriptor.length
  }

  const cdBuffer = Buffer.concat(centralParts)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054B50, 0)
  eocd.writeUInt16LE(entries.length, 8)
  eocd.writeUInt16LE(entries.length, 10)
  eocd.writeUInt32LE(cdBuffer.length, 12)
  eocd.writeUInt32LE(offset, 16)

  return Buffer.concat([...localParts, cdBuffer, eocd])
}

const helper = validUserscript.replace('115Master', '115Master Magnet Helper').replaceAll('/115master.', '/115master-magnet.')
export const entries = [
  { name: '115master.user.js', content: validUserscript },
  { name: '115master.meta.js', content: validUserscript.split('\nconsole.log')[0] },
  { name: '115master-magnet.user.js', content: helper },
  { name: '115master-magnet.meta.js', content: helper.split('\nconsole.log')[0] },
]
const defaultZip = createZip(entries)

export function setup(options = {}) {
  const writes = []
  const messages = []
  const downloads = []
  const uploads = []
  const artifacts = options.artifacts ?? [
    { id: 789, name: `115master-pr-404-${merge}`, expired: false },
  ]
  const comments = options.comments ?? []
  const pull = {
    state: options.closed ? 'closed' : 'open',
    head: { sha: options.head ?? sha, repo: { id: options.repository ?? (options.fork ? 2 : 1) } },
  }
  const zipData = options.zipData ?? defaultZip
  const github = {
    rest: {
      actions: {
        listWorkflowRunArtifacts() {},
        async downloadArtifact(input) {
          downloads.push(input)
          return {
            data: zipData.buffer.slice(zipData.byteOffset, zipData.byteOffset + zipData.byteLength),
          }
        },
      },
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
    eventName: 'workflow_run',
    runId: 123,
    payload: {
      workflow_run: {
        id: 123,
        run_number: 7,
        run_attempt: options.attempt ?? 1,
        event: 'pull_request',
        conclusion: 'success',
        head_sha: sha,
        head_repository: { id: options.fork ? 2 : 1 },
        pull_requests: options.fork ? [] : [{ number: 404 }],
      },
    },
  }
  const core = {
    info(message) {
      messages.push(message)
    },
  }
  const fetchImpl = options.fetchImpl ?? (async (url, init) => {
    uploads.push({ url, init })
    return new Response(null, { status: 200 })
  })

  return {
    github,
    context,
    core,
    env: options.env ?? { ...defaultR2Env },
    fetchImpl,
    ...(options.extractUserscript ? { extractUserscript: options.extractUserscript } : {}),
    ...(options.uploadUserscript ? { uploadUserscript: options.uploadUserscript } : {}),
    writes,
    messages,
    downloads,
    uploads,
  }
}
