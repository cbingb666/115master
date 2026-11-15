import { describe, expect, it } from 'vitest'
import { splitFileName } from '../fileName'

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
})
