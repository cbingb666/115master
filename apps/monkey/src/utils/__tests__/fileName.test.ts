// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import {
  displayWidth,
  formatFileNameListSummary,
  formatFileNameSummary,
  getFileNameWrapParts,
  renderFileNameToElement,
  splitFileName,
  splitFileNameForMatch,
} from '../fileName'

describe('displayWidth', () => {
  it('将 ASCII 计为 1，中文、全角与 Emoji 计为 2', () => {
    expect(displayWidth('abc.mp4')).toBe(7)
    expect(displayWidth('中文.mp4')).toBe(8)
    expect(displayWidth('👨‍👩‍👧‍👦')).toBe(2)
    expect(displayWidth('（修订二）')).toBe(10)
  })
})

describe('splitFileName', () => {
  it.each([
    ['旅行记录-春季山间徒步.mp4', '旅行记录-春季山', '间徒步.mp4'],
    ['archive.tar.gz', 'arch', 'ive.tar.gz'],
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

  it('校验合法扩展名，不把中文或超长伪后缀当成扩展名', () => {
    expect(splitFileName('我的文档.2026.05.最终版（修订二）')).toEqual({
      start: '我的文档.2026.05.最终版（修',
      end: '订二）',
    })
    expect(splitFileName('a.verylongextensionname')).toEqual({
      start: 'a.verylongextensionn',
      end: 'ame',
    })
    expect(splitFileName('backup.2026')).toEqual({
      start: 'backup.',
      end: '2026',
    })
    expect(splitFileName('archive.001')).toEqual({
      start: 'arch',
      end: 'ive.001',
    })
    expect(splitFileName('archive.7z')).toEqual({
      start: 'arch',
      end: 'ive.7z',
    })
  })

  it('识别复合扩展名并在长后缀时避免反杀开头', () => {
    expect(splitFileName('backup_2026-11-29_database.tar.gz')).toEqual({
      start: 'backup_2026-11-29_datab',
      end: 'ase.tar.gz',
    })
    expect(splitFileName('GamePack.part01.rar')).toEqual({
      start: 'GameP',
      end: 'ack.part01.rar',
    })
    expect(splitFileName('Movie.2026.2160p.WEB-DL.H265.zh-Hans.ass')).toEqual({
      start: 'Movie.2026.2160p.WEB-DL.H265',
      end: '.zh-Hans.ass',
    })
    expect(splitFileName('script.user.js')).toEqual({
      start: 'scr',
      end: 'ipt.user.js',
    })
  })

  it('按语义词元边界保留完整尾部编号与标签', () => {
    expect(splitFileName('hhd800.com@SSIS-001-C_4K_60fps.mp4')).toEqual({
      start: 'hhd800.com@SSIS-001-C_4K_',
      end: '60fps.mp4',
    })
    expect(splitFileName('2026-05-01_14-30-22_IMG_0042.HEIC')).toEqual({
      start: '2026-05-01_14-30-22_IMG_',
      end: '0042.HEIC',
    })
    expect(splitFileName('Series.S01E01.1080p.BluRay.x264-GROUP.mkv')).toEqual({
      start: 'Series.S01E01.1080p.BluRay.x264-',
      end: 'GROUP.mkv',
    })
    expect(splitFileName('[SubGroup][Frieren][1080p][CHS].mkv')).toEqual({
      start: '[SubGroup][Frieren][1080p]',
      end: '[CHS].mkv',
    })
    expect(splitFileName('[SubGroup][Frieren_Beyond_Journeys_End][S01E01][1080p][HEVC_10bit][CHS_JPN].mkv')).toEqual({
      start: '[SubGroup][Frieren_Beyond_Journeys_End][S01E01][1080p][HEVC_10bit][CHS_',
      end: 'JPN].mkv',
    })
  })

  it('文件夹名称只保留末尾字符，不把名称中的点当成扩展名', () => {
    expect(splitFileName('旅行记录.2026年春季', { directory: true })).toEqual({ start: '旅行记录.2026', end: '年春季' })
    expect(splitFileName('春季旅行归档资料', { directory: true })).toEqual({ start: '春季旅行归', end: '档资料' })
  })

  it('保留阿拉伯文连写单词的完整字形', () => {
    expect(splitFileName('مرحبا.txt')).toEqual({ start: 'مرحبا', end: '.txt' })
  })
})

describe('splitFileNameForMatch', () => {
  it('命中位于前部或尾部时返回 null', () => {
    const name = 'Series.S01E01.1080p.BluRay.x264-GROUP.mkv'
    expect(splitFileNameForMatch(name, 0, 6)).toBeNull()
    expect(splitFileNameForMatch(name, name.indexOf('GROUP'), name.length)).toBeNull()
    expect(splitFileNameForMatch(name, -1, 4)).toBeNull()
    expect(splitFileNameForMatch(name, 12, 12)).toBeNull()
  })

  it('命中位于中段时返回完整无重叠的四段切分', () => {
    const name = 'Series.S01E01.1080p.BluRay.x264-GROUP.mkv'
    const matchStart = name.indexOf('BluRay')
    const matchEnd = matchStart + 'BluRay'.length
    const result = splitFileNameForMatch(name, matchStart, matchEnd)
    expect(result).toEqual({
      before: 'Series.S01E01.1080p.',
      match: 'BluRay',
      after: '.x264-',
      tail: 'GROUP.mkv',
    })
    expect(result!.before + result!.match + result!.after + result!.tail).toBe(name)
  })

  it('命中跨越 start 与 end 边界时保持拼接等于原名', () => {
    const name = 'Series.S01E01.1080p.BluRay.x264-GROUP.mkv'
    const matchStart = name.indexOf('x264-GRO')
    const matchEnd = matchStart + 'x264-GRO'.length
    const result = splitFileNameForMatch(name, matchStart, matchEnd)
    expect(result).not.toBeNull()
    expect(result!.before + result!.match + result!.after + result!.tail).toBe(name)
    expect(result!.after).toBe('')
  })
})

describe('getFileNameWrapParts', () => {
  it('按原始位置标记编号、分隔符和扩展名，且不产出 inline-block ending', () => {
    expect(getFileNameWrapParts('x@ABP-178_tag_wm.mp4')).toEqual([
      { kind: 'text', text: 'x@', start: 0 },
      { kind: 'break', offset: 2 },
      { kind: 'text', text: 'ABP-', start: 2 },
      { kind: 'join', offset: 6 },
      { kind: 'text', text: '178', start: 6 },
      { kind: 'break', offset: 9 },
      { kind: 'text', text: '_tag', start: 9 },
      { kind: 'break', offset: 13 },
      { kind: 'text', text: '_wm', start: 13 },
      { kind: 'join', offset: 16 },
      { kind: 'text', text: '.mp4', start: 16 },
    ])
  })

  it('为字幕组方括号、路径斜杠和 Scene 多点号提供断行点，并保护短版本号与长连字符链', () => {
    const subName = '[SubGroup][Frieren_End][S01E01][1080p].mkv'
    const subParts = getFileNameWrapParts(subName)
    expect(subParts).toContainEqual({ kind: 'break', offset: subName.indexOf('[Frieren') })
    expect(subParts).toContainEqual({ kind: 'break', offset: subName.indexOf('[S01E01]') })
    expect(subParts).toContainEqual({ kind: 'break', offset: subName.indexOf('[1080p]') })
    expect(subParts).toContainEqual({ kind: 'join', offset: subName.indexOf('.mkv') })

    const sceneName = 'Series.S01E01.1080p.BluRay.v2.3.x264.mkv'
    const sceneParts = getFileNameWrapParts(sceneName)
    expect(sceneParts).toContainEqual({ kind: 'break', offset: sceneName.indexOf('S01E01') })
    expect(sceneParts).toContainEqual({ kind: 'break', offset: sceneName.indexOf('1080p') })
    expect(sceneParts).toContainEqual({ kind: 'break', offset: sceneName.indexOf('BluRay') })
    expect(sceneParts).not.toContainEqual({ kind: 'break', offset: sceneName.indexOf('3.x264') })
    expect(sceneParts).toContainEqual({ kind: 'break', offset: sceneName.indexOf('x264') })

    const chainName = '2026-05-01-14-30-22.mp4'
    const chainJoins = getFileNameWrapParts(chainName).filter(part => part.kind === 'join')
    expect(chainJoins).toEqual([
      { kind: 'join', offset: chainName.indexOf('05') },
      { kind: 'join', offset: chainName.indexOf('01') },
      { kind: 'join', offset: chainName.indexOf('.mp4') },
    ])

    const pathName = 'Season 01/Episode 01.mkv'
    expect(getFileNameWrapParts(pathName)).toContainEqual({ kind: 'break', offset: pathName.indexOf('Episode') })
  })

  it('保留混合文字和 emoji 的原始字符串偏移', () => {
    const name = '👩‍💻 例子＠文档－٢٠٢٤.mkv'
    const parts = getFileNameWrapParts(name, { directory: true })
    expect(parts).toContainEqual({ kind: 'join', offset: name.indexOf('٢٠٢٤') })
    const text = parts.filter(part => 'text' in part)
    expect(text.map(part => part.text).join('')).toBe(name)
    for (const part of text)
      expect(name.slice(part.start, part.start + part.text.length)).toBe(part.text)
  })

  it('多点号后紧跟非 BMP 代理对字符时仍产出语义断行点', () => {
    const name = 'Series.𝐀𝐁𝐂.1080p.mkv'
    const parts = getFileNameWrapParts(name)
    expect(parts).toContainEqual({ kind: 'break', offset: name.indexOf('𝐀𝐁𝐂') })
    expect(parts).toContainEqual({ kind: 'break', offset: name.indexOf('1080p') })
    const text = parts.filter(part => 'text' in part)
    expect(text.map(part => part.text).join('')).toBe(name)
    for (const part of text)
      expect(name.slice(part.start, part.start + part.text.length)).toBe(part.text)
  })
})

describe('formatFileNameSummary & formatFileNameListSummary', () => {
  const graphemeSegmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
  const countGraphemes = (text: string) => Array.from(graphemeSegmenter.segment(text)).length

  it('短文件名原样返回，超长文件名保留首尾并受限于字素上限', () => {
    expect(formatFileNameSummary('short.mp4', 30)).toBe('short.mp4')
    const longName = 'Super_Long_Movie_Title_2026_1080p_BluRay_x265_60fps.mp4'
    const summary = formatFileNameSummary(longName, 30)
    expect(countGraphemes(summary)).toBeLessThanOrEqual(30)
    expect(summary).toContain('…')
    expect(summary.endsWith('60fps.mp4')).toBe(true)
  })

  it('在任意小字素上限下严格满足字素长度不超过 maxGraphemes', () => {
    for (const name of ['abcdef.mp4', 'ab.mp4', '👨‍👩‍👧‍👦🎉🎊🎈.mp4']) {
      for (const limit of [1, 2, 3, 4, 5, 10, 30]) {
        const result = formatFileNameSummary(name, limit)
        expect(countGraphemes(result)).toBeLessThanOrEqual(limit)
      }
    }
    expect(formatFileNameSummary('', 1)).toBe('')
    expect(formatFileNameSummary('abcdef.mp4', 1)).toBe('…')
    expect(formatFileNameSummary('abcdef.mp4', 2)).toBe('a…')
  })

  it('批量文件名摘要最多展示前 maxItems 个并追加总数提示', () => {
    const names = [
      'A_Very_Long_Filename_Number_One_1080p_60fps.mp4',
      'B_Very_Long_Filename_Number_Two_1080p_60fps.mp4',
      'C_Third_File.mp4',
      'D_Fourth_File.mp4',
      'E_Fifth_File.mp4',
    ]
    const summary = formatFileNameListSummary(names, 2, 24)
    expect(summary).toContain('、')
    expect(summary).toContain('等 5 个文件')
    expect(summary).not.toContain('C_Third_File')
  })
})

describe('renderFileNameToElement', () => {
  it('使用 bdi 渲染尾部并保持 textContent 等于原始文件名', () => {
    const el = document.createElement('span')
    const name = '2026-05-01_IMG_0042.HEIC'
    renderFileNameToElement(el, name, { startClass: 'app-image-name-start' })

    expect(el.dir).toBe('auto')
    expect(el.title).toBe(name)
    expect(el.getAttribute('aria-label')).toBe(name)
    expect(el.textContent).toBe(name)
    expect(el.querySelector('.app-image-name-start')?.textContent).toBe('2026-05-01_IMG_')
    expect(el.querySelector('bdi.app-file-name-tail')?.textContent).toBe('0042.HEIC')
  })

  it('短文件名退化为单个子节点不重复文本', () => {
    const el = document.createElement('span')
    renderFileNameToElement(el, 'ab.mp4', { startClass: 'app-image-name-start' })

    expect(el.children).toHaveLength(1)
    expect(el.textContent).toBe('ab.mp4')
  })
})
