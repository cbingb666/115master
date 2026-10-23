import type { Share } from '@115master/drive115'
import { describe, expect, it } from 'vitest'
import { getFilesItemParent } from '../filesItem'

describe('getFilesItemParent', () => {
  it.each([
    [{ fc: 1, cid: '42', pid: '0' }, '42'],
    [{ fc: 1, pid: '42' }, '42'],
    [{ fc: 1, cid: 'invalid', pid: '42' }, '42'],
    [{ fc: 0, cid: '42', pid: '7' }, '7'],
    [{ fc: 0, cid: '42', pid: '0' }, '0'],
    [{ fc: 1, cid: '90071992547409931', pid: '0' }, '90071992547409931'],
    [{ fc: 1 }, ''],
    [{ fc: 0, cid: '42', pid: '../7' }, ''],
  ])('resolves the containing directory without confusing it with the result ID: %o', (item, parent) => {
    expect(getFilesItemParent(item as Share.Entity.FilesItem)).toBe(parent)
  })
})
