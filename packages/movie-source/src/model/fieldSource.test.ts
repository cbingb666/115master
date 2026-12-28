import { describe, expect, it } from 'vitest'
import { movieSourceEntry } from './fieldSource.ts'

describe('movieSourceEntry', () => {
  it.each([
    'http://javdb.com/v/demo',
    'https://javdb.com.evil.test/v/demo',
    'https://user@javdb.com/v/demo',
    'https://javdb.com/search?q=demo',
    'https://javdb.com/v/demo?redirect=other',
    'https://javdb.com/v/demo#other',
    'https://javdb.com/v/../other',
    'https://javdb.com/v/%2F',
    'https://javdb.com/',
    'javascript:alert(1)',
  ])('keeps only the site for %s', (detailUrl) => {
    expect(movieSourceEntry({ id: 'JavDB', detailUrl })).toEqual({ id: 'JavDB' })
  })

  it('does not link a provider to a different site', () => {
    const detailUrl = 'https://www.imdb.com/title/tt1234567/'
    expect(movieSourceEntry({ id: 'Cinemeta', detailUrl })).toEqual({ id: 'Cinemeta' })
    expect(movieSourceEntry({ id: 'IMDb', detailUrl })).toEqual({ id: 'IMDb', detailUrl })
  })

  it('accepts only AVBase work paths with an optional studio prefix', () => {
    for (const slug of ['DEMO-123', 'studio:DEMO-123']) {
      const entry = { id: 'AVBase', detailUrl: `https://www.avbase.net/works/${slug}` } as const
      expect(movieSourceEntry(entry)).toEqual(entry)
    }
    for (const path of ['/works?q=DEMO-123', '/works/studio:', '/works/DEMO-123?next=other', '/works/a:b:c']) {
      expect(movieSourceEntry({ id: 'AVBase', detailUrl: `https://www.avbase.net${path}` })).toEqual({ id: 'AVBase' })
    }
  })
})
