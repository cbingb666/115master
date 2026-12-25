import { describe, expect, it } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'
import { isSpaceRoute, routes } from '../routes'

function resolvePath(path: string) {
  const router = createRouter({
    history: createMemoryHistory(),
    routes,
  })
  return router.resolve(path)
}

describe('routes', () => {
  it.each([
    '/library/unknown-page',
    '/video/',
    '/drive/0/files/9138?from=bookmark&tab=all&sort=name&page=3',
  ])('routes unmatched address %s to not-found without rewriting it', (path) => {
    const resolved = resolvePath(path)

    expect(resolved.name).toBe('not-found')
    expect(resolved.fullPath).toBe(path)
  })

  it.each(['/', '/drive/0', '/drive/trash', '/tags', '/video/abc', '/login', '/mcp'])('keeps existing route %s resolvable', (path) => {
    expect(resolvePath(path).name).not.toBe('not-found')
  })

  it('keeps not-found outside the Space shell', () => {
    expect(isSpaceRoute('not-found')).toBe(false)
    expect(isSpaceRoute('video')).toBe(false)
    expect(isSpaceRoute('drive')).toBe(true)
    expect(isSpaceRoute('tags')).toBe(true)
    expect(isSpaceRoute('trash')).toBe(true)
  })
})
