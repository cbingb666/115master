import { describe, expect, it } from 'vitest'
import { getSeries } from './index.ts'

describe('getSeries', () => {
  it('忽略前缀大小写并返回规范前缀和目录依据', () => {
    expect(getSeries('ipx')).toEqual({
      prefix: 'IPX',
      compactSerialNormalization: 'trim-five-digit-padding',
      source: {
        kind: 'official-catalog',
        reference: 'https://ideapocket.com/search/list?countup=0&keyword=IPX',
      },
    })
  })

  it('新核实系列默认保留原始流水号，不推定补零规则', () => {
    expect(getSeries('SSIS')?.compactSerialNormalization).toBe('preserve')
  })

  it('未补齐官方目录依据的既有规则不标为官方核实', () => {
    expect(getSeries('MXGS')).toEqual({
      prefix: 'MXGS',
      compactSerialNormalization: 'trim-five-digit-padding',
      source: { kind: 'existing-rule' },
    })
  })

  it('用户确认样例的系列与官方目录来源区分', () => {
    expect(getSeries('siv')).toEqual({
      prefix: 'SIV',
      compactSerialNormalization: 'trim-five-digit-padding',
      source: { kind: 'confirmed-example' },
    })
  })

  it.each(['FC2-PPV', 'HEYZO', 'MD', 'MD-NS', 'MDX', 'MDX-NS', 'MKY', 'MKY-NS', 'HEYDOUGA', 'CARIB', 'TOKYO-HOT', 'XXX-AV'])('收录特殊解析规则中明确的 %s 系列', (prefix) => {
    expect(getSeries(prefix)).toEqual({
      prefix,
      compactSerialNormalization: 'preserve',
      source: { kind: 'existing-rule' },
    })
  })

  it.each([
    { alias: 'fc2', prefix: 'FC2-PPV' },
    { alias: 'fc2ppv', prefix: 'FC2-PPV' },
    { alias: 'caribbean', prefix: 'CARIB' },
    { alias: 'tokyohot', prefix: 'TOKYO-HOT' },
  ])('将 $alias 查询到规范系列 $prefix', ({ alias, prefix }) => {
    expect(getSeries(alias)?.prefix).toBe(prefix)
    expect(getSeries(alias)).toBe(getSeries(prefix))
  })

  it.each(['', 'ABC', 'SZDZ', 'XDQB', 'IP', 'IPXMORE', 'IPX-853', '011015', 'ZZ9'])('不把 %s 当作已知系列', (prefix) => {
    expect(getSeries(prefix)).toBeUndefined()
  })
})
