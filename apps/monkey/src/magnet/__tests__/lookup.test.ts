// @vitest-environment jsdom

import type { IRequest, RequestOptions } from '@115master/shared'
import { InfraError } from '@115master/shared'
import { describe, expect, it, vi } from 'vitest'
import { anchorLink, candidates, parseMagnet } from '../candidate'
import { lookup, recheck } from '../lookup'
import { magnetTheme } from '../theme'

const hash = 'ab'.repeat(20)
const url = `magnet:?xt=urn:btih:${hash}`
const signal = new AbortController().signal
const task = { info_hash: hash.toUpperCase(), url: `${url}&dn=old`, status: 2, move: 1, file_id: '4', wp_path_id: '1', size: 4000000000 }
const other = { ...task, info_hash: 'cd'.repeat(20), url: url.replace(hash, 'cd'.repeat(20)) }
const rows = [
  { fid: '4', cid: '30', s: 4000000000, n: '正片.mkv', iv: 1 },
  { fid: '5', cid: '2', s: 6000000000, n: '资料.zip', iv: 0 },
  { fid: '6', cid: '2', s: 100000000, n: '预告片.mp4', iv: 1 },
  { fid: '7', cid: '2', s: 685000000, n: '花絮.mp4', iv: 1 },
  { fid: '8', cid: '1', s: 9000000000, n: '同目录.mp4', iv: 1 },
  { fid: '9', cid: '2', s: 8000000000, n: '混入.mp4', iv: 1 },
].map(row => ({ ...row, pc: `pc${row.fid}`, fc: 1 }))
const group = { ...task, file_id: '2', size: 10785000000, move_count: 4, files: rows.slice(0, 4).map(({ fid }) => ({ file_id: fid })) }

function sample(pages: unknown[][] = [[task]]) {
  const calls: number[] = []
  const state = { users: [123], unavailable: false, incomplete: false, mismatch: false, hidden: false, wrongParent: false }
  const get = vi.fn(async (href: string, options: RequestOptions) => {
    const params = options.params as { page: number, cid: string }
    const { page, cid } = params
    const path = new URL(href).pathname
    if (path === '/')
      return Response.json({ state: true, data: { uid: state.users.length > 1 ? state.users.shift() : state.users[0] } })
    if (path === '/web/') {
      calls.push(page)
      return Response.json({ state: true, page, page_count: pages.length, count: pages.flat().length, tasks: pages[page - 1] })
    }
    if (path === '/category/get') {
      const row = rows.find(item => item.fid === cid)
      return Response.json({
        state: true,
        hidden: state.hidden,
        data: {
          file_id: cid,
          parent_id: row?.cid,
          paths: [{ file_id: '2' }, { file_id: row?.cid }],
          file_category: row ? 1 : 0,
          file_size: row?.s,
          pick_code: state.mismatch ? 'other' : row?.pc,
          availability_state: state.unavailable ? 2 : 0,
        },
      })
    }
    if (path === '/files') {
      const data = rows.filter(row => row.cid === cid).map(row => state.wrongParent ? { ...row, cid: undefined, pid: '999' } : row)
      return Response.json({ state: true, offset: 0, count: data.length + Number(state.incomplete), path: [{ cid }], data })
    }
    throw new Error('unexpected')
  })
  const request = { get } as unknown as IRequest
  const first = () => lookup(hash, 1, signal, undefined, request)
  return { first, calls, request, state, get }
}

describe('magnet result ownership', () => {
  it('checks a file by result id and stops if it disappears or the account changes', async () => {
    const { first, state, request } = sample()
    const result = await first()
    expect(result).toMatchObject({ kind: 'ready', videos: [{ id: '4', pick: 'pc4' }] })
    const play = () => recheck(result.videos![0]!, '123', signal, request)
    expect(await play()).toEqual({ kind: 'ready' })
    state.users = [123, 124]
    expect(await play()).toEqual({ kind: 'account' })
    state.users = [123]
    state.unavailable = true
    expect(await play()).toEqual({ kind: 'expired' })
    expect(await first()).toMatchObject({ kind: 'missing' })
  })

  it('sorts only complete manifest members including nested files and excludes archives and injected siblings', async () => {
    const { first, state } = sample([[group]])
    expect((await first()).videos?.map(file => file.id)).toEqual(['4', '7', '6'])
    state.incomplete = true
    expect(await first()).toEqual({ kind: 'unknown' })
    state.incomplete = false
    state.mismatch = true
    expect(await first()).toEqual({ kind: 'unknown' })
    state.mismatch = false
    state.wrongParent = true
    expect(await first()).toEqual({ kind: 'unknown' })
    state.wrongParent = false
    state.hidden = true
    expect(await first()).toEqual({ kind: 'unknown' })
  })

  it.each([
    [{ ...task, status: 0, move: 0 }, 'waiting'],
    [{ ...task, status: 4, move: 0 }, 'searching'],
    [{ ...task, status: 1, move: 0, percentDone: 64 }, 'busy'],
    [{ ...task, move: 0 }, 'saving'],
    [{ ...task, move: 2 }, 'partial'],
    [{ ...task, display_status: 'forbidden' }, 'failed'],
    [{ ...task, display_status: 'failed' }, 'failed'],
    [{ ...task, display_status: 'pending' }, 'unknown'],
    [{ ...task, file_id: undefined, wp_path_id: undefined }, 'missing'],
    [{ ...task, files: [{ file_id: '5' }] }, 'unknown'],
    [{ ...task, file_id: '5', size: 6000000000 }, 'none'],
    [{ ...task, file_id: '1' }, 'folder'],
    [{ ...task, file_id: '' }, 'folder'],
    [{ ...group, files: undefined }, 'folder'],
    [{ ...group, files: group.files.slice(1) }, 'folder'],
    [{ ...group, files: group.files.map(row => ({ id: row.file_id })) }, 'unknown'],
    [{ ...task, info_hash: other.info_hash }, 'unknown'],
    [{ ...task, url: undefined }, 'unknown'],
  ] as const)('does not offer playback for %o', async (record, kind) => {
    const result = await sample([[record]]).first()
    expect(result.kind).toBe(kind)
    expect(result.videos).toBeUndefined()
  })

  it('only advances on request, rejects account changes and inconsistent pagination', async () => {
    const { first, calls, request, state } = sample([[other], [task], [{ url: 'https://example.org' }]])
    const one = await first()
    expect(one.kind).toBe('more')
    expect(calls).toEqual([1])
    expect((await lookup(hash, 2, signal, one, request)).kind).toBe('ready')
    expect(calls).toEqual([1, 2])
    state.users = [222]
    expect(await lookup(hash, 2, signal, one, request)).toEqual({ kind: 'account' })
    expect(calls).toEqual([1, 2])
    state.users = [123, 222]
    expect(await first()).toEqual({ kind: 'account' })
    const repeated = sample([[other], [other]])
    expect((await lookup(hash, 2, signal, await repeated.first(), repeated.request)).kind).toBe('unknown')
  })

  it('does not infer absence before the final page or on errors', async () => {
    const { first, request, state, get } = sample([[other], [{ url: 'https://example.org/2' }], [{ url: 'https://example.org/3' }]])
    const second = await lookup(hash, 2, signal, await first(), request)
    expect(second.kind).toBe('more')
    expect((await lookup(hash, 3, signal, second, request)).kind).toBe('empty')
    state.users = [0]
    expect((await first()).kind).toBe('login')
    get.mockRejectedValueOnce(new InfraError('请求超时', ''))
    expect((await first()).kind).toBe('timeout')
  })
})

it('retains the complete link, enables correction only for explicit anchors, and understands base32', () => {
  const value = `${url}&dn=A%20B+1&tr=https://a.example/&tr=udp://b.example:80`
  expect(parseMagnet(value)).toMatchObject({ value, btih: hash })
  expect(parseMagnet(url.replace(hash, 'A'.repeat(32))).btih).toBe('0'.repeat(40))
  for (const text of [`${url}。`, url.slice(0, -1)]) {
    expect(anchorLink(text)).toBe(text)
    expect(parseMagnet(text).error).toBeTruthy()
  }
  expect([...candidates(url.slice(0, -1))]).toHaveLength(0)
  for (const text of ['', `${value}。`, `${url}&xt=urn:btih:${hash}`, `${url}&dn=%ZZ`, `${url}\n${url}`])
    expect(parseMagnet(text).error).toBeTruthy()
})

it('composites card colors, then falls back to a single declaration or system', () => {
  document.body.innerHTML = '<div style="background:white"><span><a></a></span></div>'
  const card = document.querySelector('span')!
  const link = document.querySelector('a')!
  expect(magnetTheme(link)).toBe('light')
  card.style.backgroundColor = 'rgba(0,0,0,.8)'
  expect(magnetTheme(link)).toBe('dark')
  card.style.backgroundImage = 'linear-gradient(black,white)'
  card.style.colorScheme = 'dark'
  expect(magnetTheme(link)).toBe('dark')
  card.style.colorScheme = 'normal'
  expect(magnetTheme(link)).toBe('light')
})
