import type { ViteDevServer } from 'vite'
import { Buffer } from 'node:buffer'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'vite'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'

const fixture = '/gm-dev-test.js'
let vite: ViteDevServer | undefined
let cacheDir: string | undefined
let clientCode: string
let clientCacheControl: string | null
let clientUrls: string[]
let scriptName: string
let currentKey: string
let importId = 0

beforeAll(async () => {
  cacheDir = mkdtempSync(join(tmpdir(), '115master-gm-test-'))
  vite = await createServer({
    cacheDir,
    logLevel: 'silent',
    optimizeDeps: { entries: [] },
    server: { host: '127.0.0.1', watch: null, hmr: false, open: false },
    plugins: [{
      name: 'test:gm-imports',
      resolveId: id => id === fixture ? `\0${id}` : undefined,
      load: id => id === `\0${fixture}`
        ? `import { GM_xmlhttpRequest } from '$';
           import { GM_getValue } from 'vite-plugin-monkey/dist/client';
           export { GM_xmlhttpRequest, GM_getValue };`
        : undefined,
    }],
  })
  await vite.listen(0)
  const origin = vite.resolvedUrls!.local[0]!

  const loader = await fetch(new URL('/__vite-plugin-monkey.install.user.js', origin)).then(res => res.text())
  scriptName = loader.match(/^\/\/\s+@name\s+(server:\S+)/m)![1]!
  currentKey = loader.match(/__monkeyWindow-[\w-]{16}/)![0]
  const imports = await fetch(new URL(fixture, origin)).then(res => res.text())
  clientUrls = Array.from(imports.matchAll(/from "([^"]+)"/g), match => match[1]!)
  const client = await fetch(new URL(clientUrls[0]!, origin))
  expect(client.status).toBe(200)
  clientCode = await client.text()
  clientCacheControl = client.headers.get('cache-control')
})

afterAll(async () => {
  await vite?.close()
  if (cacheDir)
    rmSync(cacheDir, { recursive: true, force: true })
})

function binding(name = scriptName, namespace = '115Master') {
  return {
    GM_info: { script: { namespace, name } },
    GM_xmlhttpRequest: vi.fn(),
    GM_getValue: vi.fn(),
  }
}

async function importClient(document: object) {
  vi.stubGlobal('document', document)
  vi.stubGlobal('window', {})
  try {
    const url = `data:text/javascript;base64,${Buffer.from(clientCode).toString('base64')}#${importId++}`
    return await import(/* @vite-ignore */ url) as typeof import('vite-plugin-monkey/dist/client')
  }
  finally {
    vi.unstubAllGlobals()
  }
}

it('keeps all GM exports available from a loader installed before a metadata change', async () => {
  const installed = binding()
  const client = await importClient({ '__monkeyWindow-older_Meta-Data1': installed })

  expect(client.GM_xmlhttpRequest).toBe(installed.GM_xmlhttpRequest)
  expect(client.GM_getValue).toBe(installed.GM_getValue)
})

it('serves one revalidatable module for both GM import specifiers', () => {
  expect(clientUrls).toHaveLength(2)
  expect(clientUrls[0]).toBe(clientUrls[1])
  expect(clientCacheControl).toBe('no-cache')
})

it('prefers the current loader even when a matching older loader exists', async () => {
  const current = binding()
  const client = await importClient({ [currentKey]: current, '__monkeyWindow-older_Meta-Data1': binding() })

  expect(client.GM_xmlhttpRequest).toBe(current.GM_xmlhttpRequest)
})

it('ignores unrelated, malformed, and ambiguous older loader bindings', async () => {
  const invalidBindings = {
    '__monkeyWindow-other_Branch-001': binding('server:115M-other'),
    '__monkeyWindow-name_space-00001': binding(scriptName, 'other'),
    '__monkeyWindow-short': binding(),
    '__monkeyWindow-no_GM-binding001': { GM_info: { script: { namespace: '115Master', name: scriptName } } },
  }
  const first = binding()
  const client = await importClient({ ...invalidBindings, '__monkeyWindow-older_Meta-Data1': first })
  expect(client.GM_xmlhttpRequest).toBe(first.GM_xmlhttpRequest)

  const ambiguous = await importClient({ ...invalidBindings, '__monkeyWindow-older_Meta-Data1': first, '__monkeyWindow-older_Meta-Data2': binding() })
  expect(ambiguous.GM_xmlhttpRequest).toBeUndefined()
})
