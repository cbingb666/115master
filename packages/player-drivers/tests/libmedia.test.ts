import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { expect, it, vi } from 'vitest'
import { avPlayerIntegrity, libmediaPackage, loadAvPlayerModule } from '../src/libmedia.js'

it('内核完整性摘要与锁定依赖一致，Fetch 拒绝内容不匹配的脚本', async () => {
  const entry = createRequire(import.meta.url).resolve(libmediaPackage)
  expect(avPlayerIntegrity).toBe(`sha256-${createHash('sha256').update(readFileSync(entry)).digest('base64')}`)

  const loadModule = vi.fn()
  const request = globalThis.fetch
  vi.stubGlobal('fetch', (_url: string, init: RequestInit) => request('data:text/javascript,export%20default%20null', init))
  try {
    await expect(loadAvPlayerModule({ loadModule })).rejects.toThrow()
    expect(loadModule).not.toHaveBeenCalled()
  }
  finally {
    vi.unstubAllGlobals()
  }
})
