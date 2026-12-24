import { readFile } from 'node:fs/promises'
import { describe, expect, it } from 'vitest'

const source = (path: string) => readFile(new URL(path, import.meta.url), 'utf8')

describe('monkey 115 request gate wiring audit', () => {
  it('installs the account gate before dynamically loading 115 and magnet entries', async () => {
    await source('../../../main.ts').then((text) => {
      const installed = text.indexOf('installMonkeyAccountGate()')
      expect(installed).toBeGreaterThan(-1)
      expect(installed).toBeLessThan(text.indexOf('import(\'./bootstrap115\')'))
      expect(installed).toBeLessThan(text.indexOf('import(\'./magnet/entry\')'))
    })
  })

  it('routes GMRequest, magnet direct requests, and OSS upload test through withAccountGate', async () => {
    for (const path of [
      '../gmRequest.ts',
      '../../../magnet/request.ts',
      '../../../components/UploadTest/UploadTest.tsx',
    ]) {
      expect(await source(path), path).toContain('withAccountGate(')
    }
  })

  it('installs both GM storage state and the global fetch wrapper', async () => {
    const text = await source('../installMonkeyAccountGate.ts')
    expect(text).toContain('installAccountGate({')
    expect(text).toContain('installFetchAccountGate()')
  })
})
