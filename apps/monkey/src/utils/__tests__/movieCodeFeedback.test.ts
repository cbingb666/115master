import { Buffer } from 'node:buffer'
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { createMovieCodeIssueUrl } from '../movieCodeFeedback'

describe('影片代码提取错误反馈链接', () => {
  it.each([
    { filename: 'ABC-123.mp4', code: 'ABC-123' },
    { filename: '[示例🎬]ipx00853hhb.mp4', code: 'IPX-853' },
    { filename: 'ABC-123 & # = + %.mp4', code: 'ABC-123' },
    { filename: '旅行记录😀.mp4', code: '未识别' },
  ])('用 UTF-8 Base64 预填 $filename 的名称和实际识别结果', ({ filename, code }) => {
    const url = new URL(createMovieCodeIssueUrl(filename))

    expect(url.origin + url.pathname).toBe('https://github.com/cbingb666/115master/issues/new')
    expect(url.searchParams.get('template')).toBe('movie_code_error.yml')
    expect(url.searchParams.get('filename-base64')).toBe(Buffer.from(filename, 'utf8').toString('base64'))
    expect(url.searchParams.get('movie-code-base64')).toBe(Buffer.from(code, 'utf8').toString('base64'))
    expect([...url.searchParams.keys()].sort()).toEqual(['filename-base64', 'movie-code-base64', 'template'])
    expect(url.hash).toBe('')
  })

  it('使用与 issue 表单一致的字段，并说明 Base64 可还原', () => {
    const template = readFileSync(new URL('../../../../../.github/ISSUE_TEMPLATE/movie_code_error.yml', import.meta.url), 'utf8')
    const url = new URL(createMovieCodeIssueUrl('ABC-123.mp4'))

    for (const key of url.searchParams.keys()) {
      if (key !== 'template')
        expect(template).toContain(`id: ${key}`)
    }
    expect(template).toContain('id: expected-code')
    expect(template).toMatch(/^title: 影片代码提取错误$/m)
    expect(template).toContain('bug:movie-code')
    expect(template).toMatch(/^type: Bug$/m)
    expect(template).toContain('UTF-8 Base64')
    expect(template).toContain('编码可还原')
    expect(template).toContain('内容可公开')
  })
})
