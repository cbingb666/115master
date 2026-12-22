import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { treeFeatures } from '../src/tree.ts'
import { directory } from './context.ts'
import { folds, review, supplement, weak } from './development.ts'
import { model, prompt } from './luna.ts'

it('区分主文件、独立推广、配套和用途不明的链接', () => {
  const classify = (name: string) => weak({ id: '1', name }, -1, '普通')
  expect(classify('入群免费领取福利.jpg')).toBe(1)
  expect(classify('海报设计教程.pdf')).toBe(0)
  expect(classify('课程参考手册.url')).toBe(0)
  expect(classify('入口.url')).toBe(-1)
  expect(weak({ name: '放映.example.org.mkv', id: '2', size: 2 ** 30 }, 0)).toBe(0)
  expect(review(0, 'A')).toBe(-2)
  expect(review(-2, 'B')).toBe(-2)
  expect(review(-1, 'D')).toBe(-1)
  expect(review(-1, 'C')).toBe(0)
  expect(treeFeatures({ name: '测试' }, 'intent')).toHaveLength(44)
})

it('来源与数字模板传递隔离', () => {
  const rows = ['片单1.jpg', '片单2.jpg', '课表.png'].map((name, i) => ({ id: String(i), name, source: i ? '乙' : '甲' }))
  expect(new Set(folds(rows, [1, 0, -1])).size).toBe(1)
})

it('同一目录验证配套和系列，缺页或搜索时禁用', () => {
  const names = ['夏日01.mkv', '夏日01.zh.srt', '夏日02.mkv']
  expect(directory(names, true)(names[0]).slice(0, 3)).toEqual([1, 1, Math.log1p(2)])
  expect(directory(names, false)(names[0])).toEqual([0, 0, 0, 0, 0])
})

it('禁止工具，过滤原名，离线回放校验输入与顺序', () => {
  expect(prompt).toContain('禁止使用任何工具')
  expect(model).toBe('gpt-6-luna')
  const dir = mkdtempSync(join(tmpdir(), 'votes-'))
  try {
    const rows = [{ name: '密码.txt', id: '1' }, { name: 'cookie.txt', id: '2' }]
    const votes = supplement(rows, [0, 1], dir, true)
    expect(votes).toEqual([[0, 'D'], [1, 'D']])
    expect(supplement(rows, [0, 1], dir, false)).toEqual(votes)
    expect(() => supplement(rows, [1, 0], dir, false)).toThrow()
    expect(() => supplement(rows, [2], dir, false)).toThrow()
  }
  finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
