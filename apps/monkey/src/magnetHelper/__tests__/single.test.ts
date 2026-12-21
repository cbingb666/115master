import type { Permit } from '../channel'
import { describe, expect, it, vi } from 'vitest'
import { anchorLink, candidates, isSingleLink } from '../candidate'
import { encoder, isFresh, isolatedManager, lifetime, randomId } from '../channel'
import { outcome, validPermit } from '../receiver'

vi.mock('$', () => ({ GM: {}, GM_registerMenuCommand: vi.fn() }))

const hash = 'ab'.repeat(20)
const base32 = 'K'.repeat(32)
const v1 = `magnet:?xt=urn:btih:${hash}`
const v2 = `xt=urn:btmh:1220${'c'.repeat(64)}`
const file = `ed2k://|file|春季 图集%7C+示例.zip|1234|${'f'.repeat(32)}|`
const long = `${v1}&dn=示例%7C+A%26B${'&tr=udp%3A%2F%2Ftracker.invalid%3A80'.repeat(1024)}`

describe('单条候选', () => {
  it.each([
    `${file}/`,
    `${file}h=${base32}|/`,
    v1,
    v1.replace(hash, base32),
    `magnet:?${v2}`,
    `${v1}&${v2}`,
    v1.replace('urn:btih:', 'urn%3Abtih%3A'),
    long,
  ])('保持第 %# 条原串及文本偏移', (raw) => {
    expect(isSingleLink(raw)).toBe(true)
    expect([...candidates(`（${raw}），`)]).toEqual([{ start: 1, end: raw.length + 1, raw, inferred: false }])
  })

  it.each([
    file,
    `${file}h=Z|/`,
    `${file}x=1|/`,
    `${file.replace('%7C', '|')}/`,
    encodeURIComponent(`${file}/`),
    v1.slice(0, -1),
    v1.replace('xt', 'XT'),
    `${v1}&xt=x`,
    `${v1}&a=`,
    `${v1}&`,
    `${v1}&dn=%0A`,
    `${v1}&tr=%XX`,
    `${v1}&tr=https://`,
    `${v1}&tr=file:///x`,
    `${v1}\n${v1}`,
    `${v1}\r`,
    `https://example.invalid/?q=${v1}`,
    `/repo/commit/${hash}`,
    `https://example.invalid/?id=${base32}`,
  ])('第 %# 条损坏或嵌入的链接不截取前缀', (raw) => {
    expect(isSingleLink(raw)).toBe(false)
    if (!/[\r\n]/.test(raw))
      expect([...candidates(raw)]).toEqual([])
  })

  it('只在孤立文本中补全散列并标记歧义', () => {
    expect(isSingleLink(hash)).toBe(false)
    expect([...candidates(`${hash} ${base32}`)]).toMatchObject([
      { raw: v1, inferred: true },
      { raw: v1.replace(hash, base32), inferred: true },
    ])
  })
})

describe('直提边界', () => {
  const permit: Permit = {
    id: randomId(),
    target: randomId(),
    direct: false,
    documentTime: performance.timeOrigin,
    source: 'https://example.invalid',
    expires: Date.now() + lifetime,
    raw: long,
    bytes: encoder.encode(long).length,
  }

  it('限制管理器及有效期', () => {
    expect(isolatedManager('Tampermonkey', '5.5.1')).toBe(false)
    expect(isolatedManager('ScriptCat', '1.1.0')).toBe(false)
    expect(isolatedManager('ScriptCat', '1.5.2')).toBe(true)
    expect(isFresh(100, 100)).toBe(false)
    expect(isFresh(100 + lifetime + 1, 100)).toBe(false)
  })

  it('复核操作、目标文档、字节数、完整性和期限', () => {
    expect(validPermit(permit, permit.id)).toBe(true)
    expect(validPermit(permit, randomId())).toBe(false)
    for (const change of [{ expires: 0 }, { bytes: long.length }, { documentTime: 0 }, { raw: hash, bytes: hash.length }])
      expect(validPermit({ ...permit, ...change }, permit.id)).toBe(false)
  })

  it('仅总状态和唯一结果项均成功才算受理', () => {
    function check(state: boolean, ...items: boolean[]) {
      return outcome({ state, code: 0, message: '', result: items.map(state => ({ state })) } as Parameters<typeof outcome>[0])
    }
    expect(check(true, true)).toBe('accepted')
    expect(check(false, true)).toBe('unknown')
    expect(check(true, false)).toBe('rejected')
    expect(check(true)).toBe('unknown')
    expect(check(true, true, true)).toBe('unknown')
  })
})

describe('锚点属性边界', () => {
  it('仅清理属性外围空白和显示名空格，保留编码、大小写与重复参数', () => {
    expect(anchorLink(` \t${long}\n`)).toBe(long)
    expect(anchorLink(`${v1}&dn=示例 A+B%20C&tr=udp://demo.invalid:80`))
      .toBe(`${v1}&dn=示例%20A+B%20C&tr=udp://demo.invalid:80`)
    expect(anchorLink(`\n${file}/ `)).toBe(`${file}/`)
    expect(isSingleLink(`${v1}&dn=示例 A`)).toBe(false)
  })

  it.each([`${v1}&dn=test ${v1}`, `${v1}\n${v1}`, `${v1}&dn=a%0A b`, `${v1}&tr=http://a b`, v1.replace('xt', 'XT'), encodeURIComponent(v1)])('不修补无效或混合地址 %#', (raw) => {
    expect(anchorLink(raw)).toBeUndefined()
  })
})
