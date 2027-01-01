import type { ImportAdapter, Release } from '@115master/offline-catalog'
import { normalizeMovieCodeKey } from '@115master/movie-code'
import { r18Adapter, resolveR18 } from '@115master/movie-source'

export const definitions = [{
  id: 'r18',
  name: 'R18.dev',
  format: 1,
  website: 'https://r18.dev/dumps',
  extension: '.sql.gz',
  release: {
    version: '2026-12-29',
    url: 'https://r18dotdev.s3.eu-west-1.wasabisys.com/dumps/r18dotdev_dump_2026-12-29.sql.gz',
    bytes: 281450544,
    sha256: '6ab60b4f0a160666691c07ccfbdac41108a28009156919ba32331e8aff27706a',
  } satisfies Release,
  adapter: r18Adapter satisfies ImportAdapter,
  key: normalizeMovieCodeKey,
  resolve: resolveR18,
}]
