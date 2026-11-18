import { describe, expect, it } from 'vitest'
import { getFileNameWrapParts, splitFileName } from '../fileName'

describe('splitFileName', () => {
  it.each([
    ['旅行记录-春季山间徒步.mp4', '旅行记录-春季山', '间徒步.mp4'],
    ['archive.tar.gz', 'archive.', 'tar.gz'],
    ['长名称没有扩展名', '长名称没有', '扩展名'],
    ['ab.mp4', '', 'ab.mp4'],
    ['.hidden', '.hid', 'den'],
    ['folder.v1/readme', 'folder.v1/rea', 'dme'],
    ['folder.v1\\a.txt', 'folder.v1\\', 'a.txt'],
    ['旅行🏖🌅🚶.mp4', '旅行', '🏖🌅🚶.mp4'],
    ['旅行记录-👨‍👩‍👧‍👦.jpg', '旅行记', '录-👨‍👩‍👧‍👦.jpg'],
    ['', '', ''],
  ])('保留 %s 的末尾字符和扩展名', (name, start, end) => {
    expect(splitFileName(name)).toEqual({ start, end })
    expect(start + end).toBe(name)
  })

  it('文件夹名称只保留末尾三个字符，不把名称中的点当成扩展名', () => {
    expect(splitFileName('旅行记录.2026年春季', { directory: true })).toEqual({ start: '旅行记录.2026', end: '年春季' })
    expect(splitFileName('春季旅行归档资料', { directory: true })).toEqual({ start: '春季旅行归', end: '档资料' })
  })

  it('保留阿拉伯文连写单词的完整字形', () => {
    expect(splitFileName('مرحبا.txt')).toEqual({ start: 'مرحبا', end: '.txt' })
  })
})

describe('getFileNameWrapParts', () => {
  it('按原始位置标记编号、分隔符和扩展名', () => {
    expect(getFileNameWrapParts('x@ABP-178_tag_wm.mp4')).toEqual([
      { kind: 'text', text: 'x@', start: 0 },
      { kind: 'break', offset: 2 },
      { kind: 'text', text: 'ABP-', start: 2 },
      { kind: 'join', offset: 6 },
      { kind: 'text', text: '178', start: 6 },
      { kind: 'break', offset: 9 },
      { kind: 'text', text: '_tag', start: 9 },
      { kind: 'ending', text: '_wm.mp4', start: 13 },
    ])
  })

  it('保留混合文字和 emoji 的原始字符串偏移', () => {
    const name = '👩‍💻 例子＠文档－٢٠٢٤.mkv'
    const parts = getFileNameWrapParts(name, { directory: true })
    expect(parts).toContainEqual({ kind: 'join', offset: name.indexOf('٢٠٢٤') })
    expect(parts.some(part => part.kind === 'ending')).toBe(false)
    const text = parts.filter(part => 'text' in part)
    expect(text.map(part => part.text).join('')).toBe(name)
    for (const part of text)
      expect(name.slice(part.start, part.start + part.text.length)).toBe(part.text)
  })
})
