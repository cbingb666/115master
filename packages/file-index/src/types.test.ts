import { describe, expect, it } from 'vitest'
import {
  classifyEntryKind,
  createFileUid,
  createSourceId,
  MassDeleteGuardError,
  parseFileUid,
} from './types.ts'

describe('types helpers', () => {
  it('constructs and validates SourceId and FileUid cleanly', () => {
    const localId = createSourceId('local', 'movies')
    expect(localId).toBe('local:movies')

    const directId = createSourceId('115:u1001')
    expect(directId).toBe('115:u1001')

    const uid = createFileUid(localId, 'dir/movie::cut.mkv')
    expect(uid).toBe('local:movies::dir/movie::cut.mkv')
    expect(parseFileUid(uid)).toEqual({
      sourceId: 'local:movies',
      nativeId: 'dir/movie::cut.mkv',
    })
  })

  it('rejects malformed SourceId and FileUid inputs', () => {
    expect(() => createSourceId('')).toThrow()
    expect(() => createSourceId('local', '   ')).toThrow()
    expect(() => createSourceId('local::bad')).toThrow()
    expect(() => createFileUid(createSourceId('local:a'), '')).toThrow()
    expect(() => parseFileUid('missing-delimiter')).toThrow()
    expect(() => parseFileUid('::only-native')).toThrow()
    expect(() => parseFileUid('only-source::')).toThrow()
  })

  it('classifies entry kinds by extension and directory flag', () => {
    expect(classifyEntryKind('Season 1', { isDirectory: true })).toBe('directory')
    expect(classifyEntryKind('Dune.Part.Two.2024.MKV')).toBe('video')
    expect(classifyEntryKind('/media/bd/disc.iso')).toBe('video')
    expect(classifyEntryKind('movie.nfo')).toBe('nfo')
    expect(classifyEntryKind('Dune.zh.ASS')).toBe('subtitle')
    expect(classifyEntryKind('poster.webp')).toBe('image')
    expect(classifyEntryKind('fanart.JPG')).toBe('image')
    expect(classifyEntryKind('README.txt')).toBe('other')
    expect(classifyEntryKind('.nfo')).toBe('other')
    expect(classifyEntryKind('no-extension')).toBe('other')
  })

  it('populates MassDeleteGuardError metadata accurately', () => {
    const sourceId = createSourceId('115', 'acc-1')
    const err = new MassDeleteGuardError({
      sourceId,
      existingCount: 200,
      staleCount: 150,
      ratio: 0.75,
      threshold: 0.5,
      minEntries: 100,
    })
    expect(err).toBeInstanceOf(Error)
    expect(err.name).toBe('MassDeleteGuardError')
    expect(err.code).toBe('MASS_DELETE_GUARD')
    expect(err.sourceId).toBe(sourceId)
    expect(err.existingCount).toBe(200)
    expect(err.staleCount).toBe(150)
    expect(err.ratio).toBe(0.75)
    expect(err.message).toContain('150/200')
  })
})
