import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import * as movieCodePkg from './index.ts'

describe('@115master/movie-code package entry', () => {
  it('exports the unified public contract', () => {
    expect(movieCodePkg.identifyMedia({ filename: 'ABC-123 [tmdb-42].mp4' })).toMatchObject({
      code: 'ABC-123',
      tmdb: { id: 42 },
    })
    expect(movieCodePkg.findMovieCodesInText('推荐 IPX-123').map(item => item.avNumber)).toEqual(['IPX-123'])
    expect(movieCodePkg.getSeries('ipx')?.prefix).toBe('IPX')
    expect(typeof movieCodePkg.calculateOshash).toBe('function')
    expect(typeof movieCodePkg.computeHttpRangeOshash).toBe('function')
    expect(movieCodePkg.MovieCodeAmbiguousError).toBeTypeOf('function')
  })

  it('declares zero runtime dependencies', () => {
    const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
      dependencies?: Record<string, string>
    }
    expect(Object.keys(pkg.dependencies ?? {})).toEqual([])
  })
})
