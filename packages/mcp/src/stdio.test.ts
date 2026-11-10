import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { isPrivateIpv4 } from '@115master/shared/mcpBridge'
import { Client } from '@modelcontextprotocol/client'
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio'
import { expect, it } from 'vitest'

it.each(['legacy', 'auto'] as const)('serves %s MCP over clean stdio from the built CLI', async (mode) => {
  const dataDir = await mkdtemp(join(tmpdir(), '115-mcp-stdio-'))
  const cli = process.env.MCP_TEST_CLI || fileURLToPath(new URL('../dist/cli.js', import.meta.url))
  const transport = new StdioClientTransport({ cwd: dirname(cli), command: process.execPath, args: [cli, '--data-dir', dataDir, '--read-only'], stderr: 'pipe' })
  const client = new Client({ name: 'fixture-client', version: '1.0.0' }, { versionNegotiation: { mode } })
  try {
    await client.connect(transport)
    const { tools } = await client.listTools()
    expect(tools.some(tool => tool.name === 'files_list')).toBe(true)
    expect(tools.some(tool => tool.name === 'files_upload')).toBe(false)
    expect(tools.some(tool => tool.name === 'auth_login')).toBe(true)
    const status = await client.callTool({ name: 'auth_status', arguments: {} })
    expect(status.structuredContent).toEqual({ result: { authenticated: false } })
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

it('exposes password-free write tools and tracks local confirmation over stdio', async () => {
  const dataDir = await mkdtemp(join(tmpdir(), '115-mcp-protected-'))
  const cli = process.env.MCP_TEST_CLI || fileURLToPath(new URL('../dist/cli.js', import.meta.url))
  const client = new Client({ name: 'fixture-client', version: '1.0.0' })
  const transport = new StdioClientTransport({ command: process.execPath, args: [cli, '--data-dir', dataDir], stderr: 'pipe' })
  try {
    await client.connect(transport)
    const { tools } = await client.listTools()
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
