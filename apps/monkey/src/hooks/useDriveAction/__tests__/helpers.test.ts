import { describe, expect, it } from 'vitest'
import { composeRenamedName, splitRenameName, summarizeErrors } from '../helpers'

describe('splitRenameName', () => {
  it.each([
    { fc: 1, n: 'video.mp4', name: 'video', extension: '.mp4' },
    { fc: 1, n: 'archive.tar.gz', name: 'archive.tar', extension: '.gz' },
    { fc: 1, n: 'README', name: 'README', extension: '' },
    { fc: 1, n: '.env', name: '.env', extension: '' },
    { fc: 1, n: 'name.', name: 'name.', extension: '' },
    { fc: 0, n: '旅行.2026', name: '旅行.2026', extension: '' },
  ] as const)('$n 按对象类型拆分可编辑名称与固定后缀', ({ fc, n, name, extension }) => {
    expect(splitRenameName({ fc, n })).toEqual({ name, extension })
  })
})

describe('composeRenamedName', () => {
  it('文件夹（无扩展名）→ 直接采用输入', () => {
    expect(composeRenamedName({ fc: 0, n: '我的文件夹' }, '新名字')).toBe('新名字')
  })

  it('文件 → 拼回原扩展名以提交完整名称', () => {
    expect(composeRenamedName({ fc: 1, n: 'video.mp4' }, 'video2')).toBe('video2.mp4')
  })

  it('输入未改主体 → 还原为原文件名', () => {
    expect(composeRenamedName({ fc: 1, n: 'a.txt' }, 'a')).toBe('a.txt')
  })

  it('多段扩展名 → 拼回最后一段', () => {
    expect(composeRenamedName({ fc: 1, n: 'archive.tar.gz' }, 'archive2')).toBe('archive2.gz')
  })

  it('名称含点的文件夹完整采用输入', () => {
    expect(composeRenamedName({ fc: 0, n: '旅行.2026' }, '旅行.2027')).toBe('旅行.2027')
  })

  it('输入中的重复后缀保留，交由用户明确修正', () => {
    expect(composeRenamedName({ fc: 1, n: 'video.mp4' }, 'video2.mp4')).toBe('video2.mp4.mp4')
  })
})

describe('summarizeErrors', () => {
  it('按错误原因聚合重复的批量任务失败信息', () => {
    expect(summarizeErrors([
      '任务已存在，请勿输入重复的链接地址',
      '任务已存在，请勿输入重复的链接地址',
      '错误的链接',
    ])).toBe('任务已存在，请勿输入重复的链接地址（2 个）；错误的链接')
  })
})
