import { createHash } from 'node:crypto'

/** 每个虚构来源包含两个目录，分页重叠一项。 */
export function fixture() {
  const titles = Array.from('春夏秋冬梅兰竹菊晨暮风雨山海星月鲸鹿松柏石林湖溪花草北南东西青赤蓝紫云雾雪霜光影')
  const pages = []
  for (const [i, title] of titles.entries()) {
    const source = `demo-${i}`
    const prefix = i % 3 ? `${title}城` : `这是一段没有空格的虚构中文长片测试片名${title}`
    const cue = ['加 群', '免费领取', '扫码', '关注公众号', '点击下载'][i % 5]
    const sha = createHash('sha1').update(source).digest('hex')
    const cid = String(2 * i + 1)
    const data = [
      { n: `${prefix}.mkv`, s: 800000000 + i, play_long: 1800 },
      { n: `${prefix}.zh.srt`, s: String(2400 + i) },
      { n: `${prefix}.jpg`, s: 23000 },
      { n: `${prefix + cue}微信１２３４５.txt`, s: 2400, sha },
      { n: `${prefix}物料${cue}二维码.jpg`, s: 23000 },
      { n: `${prefix}笔记.pdf` },
      { n: `${prefix}加群讨论.mkv`, play_long: 2000, s: 900000000 },
      { n: `${prefix}加群12345.mkv`, play_long: 2000, s: 900000000 },
    ].map((item, j) => ({ ...item, fid: `${source}-${j}`, fc: 1, cid }))
    pages.push({ source, offset: 0, count: 8, data: data.slice(0, 5) }, { source, offset: 4, count: 8, data: data.slice(4) }, { source, offset: 0, count: 1, data: [
      { fid: `${source}-copy`, cid: String(2 * i + 2), n: `${prefix}说明.txt`, sha, s: 2400 },
    ] })
  }
  return pages
}
