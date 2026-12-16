import { Buffer } from 'node:buffer'
import { createHash } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished, vi } from 'vitest'
import { prepareUserScript } from './scriptCat.ts'

it.each([
  'npm/example@1.0.0/index.js',
  'gh/cbingb666/115master@cdn-v1.0.0/115master.vendor.js',
])('validates pinned bytes for %s on both mirrors and cache hits', async (file) => {
  const root = await mkdtemp(join(tmpdir(), 'scriptcat-test-'))
  onTestFinished(async () => {
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
    await rm(root, { recursive: true, force: true })
  })
  vi.stubEnv('XDG_CACHE_HOME', root)
  const body = Buffer.from('fixture')
  const url = `https://cdn.jsdelivr.net/${file}#sha256-${createHash('sha256').update(body).digest('base64')}`
  const script = Buffer.from(`// ==UserScript==\n// @require ${url}\n// ==/UserScript==`)
  const prepare = () => prepareUserScript(script, new AbortController().signal)
  const fetch = vi.fn().mockResolvedValueOnce(new Response('invalid')).mockResolvedValueOnce(new Response(body))
  vi.stubGlobal('fetch', fetch)
  expect((await prepare()).toString()).toContain(`base64,${body.toString('base64')}`)
  await prepare()
  expect(fetch).toHaveBeenCalledTimes(2)
  const cache = join(root, '115master-playwright', `require-${createHash('sha256').update(url).digest('hex')}.js`)
  await writeFile(cache, 'invalid')
  fetch.mockImplementation(async () => new Response('invalid'))
  await expect(prepare()).rejects.toThrow('pinned')
})
