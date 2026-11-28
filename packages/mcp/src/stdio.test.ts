import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import process from 'node:process'
// eslint-disable-next-line no-restricted-imports -- 真实 CLI 子进程集成测试需短暂等待请求进入队列。
import { setTimeout } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { isPrivateIpv4 } from '@115master/shared/mcpBridge'
import { Client } from '@modelcontextprotocol/client'
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio'
import { expect, it } from 'vitest'
import { RequestControl } from './runtime/requestControl.ts'

// eslint-disable-next-line no-restricted-syntax -- 真实 CLI 子进程启停集成测试需要额外超时余量。
it.concurrent.each(['legacy', 'auto'] as const)('serves %s MCP over clean stdio from the built CLI', async (mode) => {
  const dataDir = await mkdtemp(join(tmpdir(), '115-mcp-stdio-'))
  const cli = process.env.MCP_TEST_CLI || fileURLToPath(new URL('../dist/cli.js', import.meta.url))
  const transport = new StdioClientTransport({ cwd: dirname(cli), command: process.execPath, args: [cli, '--data-dir', dataDir, '--read-only'], stderr: 'pipe' })
  const client = new Client({ name: 'fixture-client', version: '1.0.0' }, { versionNegotiation: { mode } })
  try {
    await client.connect(transport)
    const { tools } = await client.listTools()
    expect(tools.some(tool => tool.name === 'files_list')).toBe(true)
    expect(tools.some(tool => tool.name === 'files_upload')).toBe(false)
    expect(tools.filter(tool => tool.name.startsWith('video_transcode_')).map(tool => tool.name))
      .toEqual(['video_transcode_candidates'])
    expect(tools.some(tool => tool.name === 'files_download_to')).toBe(false)
    expect(tools.some(tool => tool.name === 'downloads_cancel')).toBe(false)
    expect(tools.some(tool => tool.name === 'downloads_status')).toBe(true)
    expect(tools.some(tool => tool.name === 'auth_login')).toBe(true)
    expect(tools.find(tool => tool.name === 'request_status')?.annotations?.readOnlyHint).toBe(true)
    const frequency = await client.callTool({ name: 'request_status', arguments: {} })
    expect(frequency.structuredContent).toMatchObject({ result: { business: { phase: 'normal', active: 0, intervalMs: 1500, writeIntervalMs: 3000 }, auth: { intervalMs: 2000 } } })
    const status = await client.callTool({ name: 'auth_status', arguments: {} })
    expect(status.structuredContent).toMatchObject({ result: { authenticated: false, requestControl: { business: { phase: 'normal' } } } })
    const unspecified = await client.callTool({ name: 'auth_login', arguments: {} })
    expect(unspecified.isError).toBe(true)
    expect(unspecified).not.toHaveProperty('structuredContent.result')
    expect(tools.find(tool => tool.name === 'auth_login')?.inputSchema.required).toContain('method')
    const login = await client.callTool({ name: 'auth_login', arguments: { method: 'page' } })
    const result = (login.structuredContent as Record<string, unknown>)?.result as { url: string }
    expect(result.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/#/)
    const page = await fetch(result.url)
    expect(page.status).toBe(200)
    expect(await page.text()).toContain('115Master MCP')
    const bridge = await client.callTool({ name: 'auth_login', arguments: { method: 'bridge' } })
    expect(bridge.isError).not.toBe(true)
    const bridgeResult = (bridge.structuredContent as Record<string, unknown>)?.result as { url: string }
    const query = new URLSearchParams(new URL(bridgeResult.url).hash.split('?')[1])
    expect(query.get('port')).toMatch(/^[1-9]\d{0,4}$/)
    expect(query.get('token')).toHaveLength(43)
    const host = query.get('host')
    if (host) {
      expect(isPrivateIpv4(host)).toBe(true)
      const health = await fetch(`http://${host}:${query.get('port')}/health`)
      expect(await health.json()).toEqual({ service: '115master-mcp-bridge', version: 1 })
    }
    const logout = await client.callTool({ name: 'auth_logout', arguments: {} })
    expect(logout.isError).not.toBe(true)
    const invalid = await client.callTool({ name: 'auth_login', arguments: { method: 'unsupported' } })
    expect(invalid.isError).toBe(true)
  }
  finally {
    await client.close()
    await rm(dataDir, { recursive: true, force: true })
  }
}, 15000)

// eslint-disable-next-line no-restricted-syntax -- 真实 CLI 子进程启停集成测试需要额外超时余量。
it.concurrent('exposes password-free write tools and tracks local confirmation over stdio', async () => {
  const dataDir = await mkdtemp(join(tmpdir(), '115-mcp-protected-'))
  const cli = process.env.MCP_TEST_CLI || fileURLToPath(new URL('../dist/cli.js', import.meta.url))
  const client = new Client({ name: 'fixture-client', version: '1.0.0' })
  const transport = new StdioClientTransport({ command: process.execPath, args: [cli, '--data-dir', dataDir], stderr: 'pipe' })
  try {
    await client.connect(transport)
    const { tools } = await client.listTools()
    expect(tools.some(tool => tool.name === 'files_download_to')).toBe(true)
    expect(tools.filter(tool => tool.name.startsWith('video_transcode_')).map(tool => tool.name).sort()).toEqual([
      'video_transcode_accelerate',
      'video_transcode_accelerate_batch',
      'video_transcode_accelerate_paid',
      'video_transcode_candidates',
    ])
    expect(tools.find(tool => tool.name === 'video_transcode_accelerate_paid')?.annotations)
      .toMatchObject({ readOnlyHint: false, destructiveHint: true, idempotentHint: false })
    const download = await client.callTool({ name: 'files_download_to', arguments: { pickcode: 'fixture', path: join(dataDir, 'output.txt') } })
    expect(download.structuredContent).toMatchObject({ result: { state: false, code: 'DOWNLOAD_ROOT_REQUIRED' } })
    for (const name of ['trash_delete', 'trash_empty', 'archive_extract']) {
      const tool = tools.find(tool => tool.name === name)!
      expect(tool).toBeDefined()
      expect(tool.inputSchema.properties).not.toHaveProperty('password')
      expect(tool.inputSchema.properties).not.toHaveProperty('secret')
    }
    const invalid = await client.callTool({ name: 'trash_empty', arguments: { password: '123456' } })
    expect(invalid.isError).toBe(true)
    const pending = await client.callTool({ name: 'trash_delete', arguments: { ids: ['123'] } })
    const operation = (pending.structuredContent as { result: { operationId: string, url: string, status: string } }).result
    expect(operation.status).toBe('pending')
    const status = await client.callTool({ name: 'operation_status', arguments: { operationId: operation.operationId } })
    expect(status.structuredContent).toEqual({ result: { status: 'pending' } })
    const page = await fetch(operation.url)
    expect(page.status).toBe(200)
    await client.callTool({ name: 'auth_logout', arguments: {} })
    const revoked = await client.callTool({ name: 'operation_status', arguments: { operationId: operation.operationId } })
    expect(revoked.structuredContent).toMatchObject({ result: { status: 'expired' } })
  }
  finally {
    await client.close()
    await rm(dataDir, { recursive: true, force: true })
  }
}, 15000)

// eslint-disable-next-line no-restricted-syntax -- 真实 CLI 子进程启停集成测试需要额外超时余量。
it.concurrent('cancels queued calls over SDK stdio without late requests', async () => {
  const dataDir = await mkdtemp(join(tmpdir(), '115-mcp-sdk-cancel-'))
  const cli = process.env.MCP_TEST_CLI || fileURLToPath(new URL('../dist/cli.js', import.meta.url))
  const fixture = join(dataDir, 'fetch-fixture.mjs')
  const calls = join(dataDir, 'fetch-calls.txt')
  await writeFile(calls, '')
  // All child-process fetches are isolated from the network, even if cancellation regresses.
  await writeFile(fixture, `import { appendFile } from 'node:fs/promises'; globalThis.fetch = async () => { await appendFile(${JSON.stringify(calls)}, '1'); return Response.json({ state: true, data: [], count: 0, offset: 0 }); };`)
  // eslint-disable-next-line no-restricted-syntax -- 与独立 CLI 子进程共享真实时钟状态文件。
  const control = new RequestControl(dataDir)
  const permit = await control.acquire({ lane: 'business', write: false })
  const client = new Client({ name: 'fixture-cancel', version: '1.0.0' })
  const transport = new StdioClientTransport({ command: process.execPath, args: ['--import', fixture, cli, '--data-dir', dataDir], stderr: 'pipe' })
  try {
    await client.connect(transport)
    const controller = new AbortController()
    const cancelled = client.callTool({ name: 'files_list', arguments: { cid: '0' } }, { signal: controller.signal }).catch(error => error)
    await setTimeout(150)
    controller.abort()
    expect(await cancelled).toBeInstanceOf(Error)
    await permit.complete({ kind: 'success' })

    const successful = await client.callTool({ name: 'files_list', arguments: { cid: '0' } })
    expect(successful.isError).not.toBe(true)
    expect(successful.structuredContent).toMatchObject({ result: { state: true }, pagination: { mode: 'offset' } })
    expect(await readFile(calls, 'utf8')).toBe('1')
  }
  finally {
    await permit.complete()
    await client.close()
    await rm(dataDir, { recursive: true, force: true })
  }
}, 15000)

// eslint-disable-next-line no-restricted-syntax -- 真实 CLI 子进程启停集成测试需要额外超时余量。
it.concurrent('returns structured cooldown errors over SDK stdio without sending requests', async () => {
  const dataDir = await mkdtemp(join(tmpdir(), '115-mcp-sdk-cooldown-'))
  const cli = process.env.MCP_TEST_CLI || fileURLToPath(new URL('../dist/cli.js', import.meta.url))
  const fixture = join(dataDir, 'fetch-fixture.mjs')
  const calls = join(dataDir, 'fetch-calls.txt')
  await writeFile(calls, '')
  await writeFile(fixture, `import { appendFile } from 'node:fs/promises'; globalThis.fetch = async () => { await appendFile(${JSON.stringify(calls)}, '1'); return Response.json({ state: true, data: [], count: 0, offset: 0 }); };`)
  // eslint-disable-next-line no-restricted-syntax -- 与独立 CLI 子进程共享真实时钟状态文件。
  const control = new RequestControl(dataDir)
  const blocked = await control.acquire({ lane: 'business', write: false })
  await blocked.complete({ kind: 'rate', statusCode: 429 })
  const client = new Client({ name: 'fixture-cooldown', version: '1.0.0' })
  const transport = new StdioClientTransport({ command: process.execPath, args: ['--import', fixture, cli, '--data-dir', dataDir], stderr: 'pipe' })
  try {
    await client.connect(transport)
    const rejected = await client.callTool({ name: 'folders_create', arguments: { pid: '0', cname: 'fixture-folder' } })
    expect(rejected).toMatchObject({ isError: true, structuredContent: { error: { code: 'RATE_LIMITED', action: 'wait', requestSent: false, retryAfterSeconds: expect.any(Number), resumeAt: expect.any(String) } } })
    expect((await client.callTool({ name: 'request_status', arguments: {} })).structuredContent).toMatchObject({ result: { business: { phase: 'rate', active: 0 } } })
    expect(await readFile(calls, 'utf8')).toBe('')
  }
  finally {
    await client.close()
    await rm(dataDir, { recursive: true, force: true })
  }
}, 15000)
