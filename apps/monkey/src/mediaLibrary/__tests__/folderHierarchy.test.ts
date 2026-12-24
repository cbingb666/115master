// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  clearFolderHierarchy,
  FOLDER_HIERARCHY_MAX_EDGES,
  FOLDER_HIERARCHY_REVALIDATE_MS,
  FOLDER_HIERARCHY_TTL_MS,
  folderLastCheckedFor,
  folderParentsFor,
  isFolderEdgeFresh,
  rememberFolderChecks,
  rememberFolderEdges,
  rememberFolderMetaIds,
  rememberFolderPathIds,
} from '../folderHierarchy'

const sourceA = '115:100000001'
const sourceB = '115:100000002'

describe('folderHierarchy', () => {
  beforeEach(() => {
    localStorage.clear()
    clearFolderHierarchy()
  })

  afterEach(() => {
    clearFolderHierarchy()
    localStorage.clear()
    vi.useRealTimers()
  })

  it('persists folder edges in a versioned envelope and reads them back after reload', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))
    rememberFolderMetaIds(sourceA, '107', ['0', '100', '103'], '103')
    rememberFolderPathIds(sourceA, ['0', '100', '103'])
    expect(folderParentsFor(sourceA)).toMatchObject({ 100: '0', 103: '100', 107: '103' })
    const raw = localStorage.getItem(`115Master_folder_parents_${sourceA}`)
    expect(raw).toBeTruthy()
    const parsed = JSON.parse(raw!) as { version: number, updatedAtMs: number, edges: Record<string, { parent: string, seenAt: number }> }
    expect(parsed.version).toBe(2)
    expect(parsed.updatedAtMs).toBe(Date.now())
    expect(parsed.edges['107']).toEqual({ parent: '103', seenAt: Date.now() })

    clearFolderHierarchy()
    expect(localStorage.getItem(`115Master_folder_parents_${sourceA}`)).toBeNull()
    localStorage.setItem(`115Master_folder_parents_${sourceA}`, raw!)
    expect(folderParentsFor(sourceA)).toMatchObject({ 100: '0', 103: '100', 107: '103' })
  })

  it('accepts legacy plain child-to-parent caches and refreshes timestamps on success', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))
    localStorage.setItem(`115Master_folder_parents_${sourceA}`, JSON.stringify({ 103: '100', 107: '103' }))
    expect(folderParentsFor(sourceA)).toMatchObject({ 103: '100', 107: '103' })
    expect(isFolderEdgeFresh(sourceA, '107')).toBe(true)
    rememberFolderEdges(sourceA, [['107', '108']])
    expect(folderParentsFor(sourceA)).toMatchObject({ 107: '108' })
    expect(folderParentsFor(sourceA)['107']).not.toBe('103')
  })

  it('expires stale edges after TTL and clears them from storage', () => {
    vi.useFakeTimers()
    const start = new Date('2026-01-01T00:00:00Z').getTime()
    vi.setSystemTime(start)
    rememberFolderEdges(sourceA, [['103', '100'], ['107', '103']])
    vi.setSystemTime(start + FOLDER_HIERARCHY_TTL_MS + 1)
    expect(folderParentsFor(sourceA)).toEqual({})
    const parsed = JSON.parse(localStorage.getItem(`115Master_folder_parents_${sourceA}`)!) as { edges: Record<string, unknown> }
    expect(parsed.edges).toEqual({})
  })

  it('caps retained edges per account, dropping the oldest calibrated entries', () => {
    vi.useFakeTimers()
    const start = new Date('2026-01-01T00:00:00Z').getTime()
    vi.setSystemTime(start)
    const edges: Array<readonly [string, string]> = []
    for (let index = 0; index < FOLDER_HIERARCHY_MAX_EDGES + 5; index += 1)
      edges.push([String(index + 1), String(index + 2)])
    rememberFolderEdges(sourceA, edges)
    const parents = folderParentsFor(sourceA)
    expect(Object.keys(parents)).toHaveLength(FOLDER_HIERARCHY_MAX_EDGES)
    expect(parents['1']).toBeUndefined()
    expect(parents[String(FOLDER_HIERARCHY_MAX_EDGES + 5)]).toBe(String(FOLDER_HIERARCHY_MAX_EDGES + 6))
    const parsed = JSON.parse(localStorage.getItem(`115Master_folder_parents_${sourceA}`)!) as { edges: Record<string, unknown> }
    expect(Object.keys(parsed.edges)).toHaveLength(FOLDER_HIERARCHY_MAX_EDGES)
  })

  it('recalibrates moved folders and marks fresh edges only within the revalidation window', () => {
    vi.useFakeTimers()
    const start = new Date('2026-01-01T00:00:00Z').getTime()
    vi.setSystemTime(start)
    rememberFolderEdges(sourceA, [['107', '103']])
    expect(isFolderEdgeFresh(sourceA, '107')).toBe(true)
    vi.setSystemTime(start + FOLDER_HIERARCHY_REVALIDATE_MS + 1)
    expect(isFolderEdgeFresh(sourceA, '107')).toBe(false)
    rememberFolderMetaIds(sourceA, '107', ['0', '200'], '200')
    expect(folderParentsFor(sourceA)['107']).toBe('200')
    expect(folderParentsFor(sourceA)['107']).not.toBe('103')
  })

  it('records monotonic scan calibration timestamps and caps checked folders', () => {
    vi.useFakeTimers()
    const start = new Date('2026-01-01T00:00:00Z').getTime()
    vi.setSystemTime(start)
    rememberFolderChecks(sourceA, ['101', '102'], start - 1000)
    const first = folderLastCheckedFor(sourceA)
    expect(first['101']).toBe(start - 1000)
    expect(first['102']).toBe(start - 999)
    /** 即使传入更早的墙上时间，校准时间戳也单调递增，保证轮转顺序稳定。 */
    rememberFolderChecks(sourceA, ['103'], start - 5000)
    const second = folderLastCheckedFor(sourceA)
    expect(second['103']).toBe(start - 998)
    const parsed = JSON.parse(localStorage.getItem(`115Master_folder_parents_${sourceA}`)!) as { checked?: Record<string, number> }
    expect(parsed.checked?.['103']).toBe(start - 998)

    const checkedCids = Array.from({ length: FOLDER_HIERARCHY_MAX_EDGES + 5 }, (_, index) => `f${index + 1}`)
    rememberFolderChecks(sourceA, checkedCids, start + 1000)
    const capped = folderLastCheckedFor(sourceA)
    expect(Object.keys(capped)).toHaveLength(FOLDER_HIERARCHY_MAX_EDGES)
    expect(capped['101']).toBeUndefined()
    expect(capped.f1).toBeUndefined()
    expect(capped[`f${FOLDER_HIERARCHY_MAX_EDGES + 5}`]).toBeDefined()
  })

  it('isolates accounts and clears only the requested source on cleanup', () => {
    rememberFolderEdges(sourceA, [['103', '100']])
    rememberFolderEdges(sourceB, [['103', '100']])
    clearFolderHierarchy(sourceA)
    expect(folderParentsFor(sourceA)).toEqual({})
    expect(folderParentsFor(sourceB)).toMatchObject({ 103: '100' })
    expect(localStorage.getItem(`115Master_folder_parents_${sourceA}`)).toBeNull()
    expect(localStorage.getItem(`115Master_folder_parents_${sourceB}`)).toBeTruthy()
    clearFolderHierarchy()
    expect(folderParentsFor(sourceB)).toEqual({})
  })
})
