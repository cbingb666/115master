import { getAvNumber } from '../code/index.ts'

export type MediaCategory = 'jav_code' | 'movie' | 'tv_episode' | 'anime' | 'unknown'
export type MediaConfidence = 'high' | 'medium' | 'low'

export interface ExplicitMediaIds {
  tmdb?: string
  imdb?: string
  douban?: string
}

export interface ParsedMediaIdentity {
  category: MediaCategory
  /** 番号类：归一化番号，如 SSIS-001 */
  javCode?: string
  /** 常规/剧集/动画：清洗后的主搜索片名 */
  title?: string
  /** 双语文件名拆出的英文/原名副标题 */
  altTitle?: string
  /** 发行年份（1900–2099） */
  year?: number
  /** 剧集/动画季号 */
  season?: number
  /** 剧集/动画集号 */
  episode?: number
  /** 文件名或 NFO 显式携带的外部 ID */
  explicitIds?: ExplicitMediaIds
  /** 画质与音轨/字幕线索 */
  qualityTags: string[]
  /** 识别置信度 */
  confidence: MediaConfidence
}

export interface EpisodeParseResult {
  season?: number
  episode?: number
  matchIndex: number
  isBracketEpisode: boolean
}

export interface MediaContextOptions {
  /** 可选父目录名（用于 S01E01.mkv / 01.mkv 等无剧名文件回退提取剧名） */
  parentDirName?: string
  /** 可选祖先目录名列表（从近到远，如 ['Season 1', '庆余年 (2019)']） */
  parentDirNames?: readonly string[]
  /** NFO 显式携带的 TMDB ID 列表 */
  nfoTmdbIds?: readonly string[]
}

const TMDB_MARKER = /(?<![a-z\d])tmdb(?:id)?[\s:=_-]+(\d+)(?![a-z\d])/gi
const IMDB_MARKER = /(?<![a-z\d])(?:imdb(?:id)?[\s:=_-]+)?(tt\d{7,9})(?![a-z\d])/gi
const DOUBAN_MARKER = /(?<![a-z\d])douban(?:id)?[\s:=_-]+(\d{5,10})(?![a-z\d])/gi

const VIDEO_EXT_PATTERN = /\.(?:mp4|mkv|avi|mov|wmv|flv|webm|m4v|ts|m2ts|rmvb|rm|mpg|mpeg|vob|iso|3gp|f4v|asf|ogm|ogv)$/i
const GENERIC_EXT_PATTERN = /\.[a-z][a-z\d]{1,4}$/i

/** 已知站点域名前缀（如 www.98T.la@ / [ThZu.Cc] / jpsao.com-）与发布组站点尾标（如 DTS-10012@MKVHome） */
const SITE_DOMAIN_TLDS = ['com', 'net', 'org', 'tv', 'cc', 'la', 'me', 'info', 'biz', 'cn', 'co', 'io', 'in', 'xyz', 'top', 'club', 'site', 'online']
const SITE_DOMAIN_PATTERN = String.raw`(?:[a-z0-9-]+\.)+(?:${SITE_DOMAIN_TLDS.join('|')})`
const LEADING_SITE_PREFIX_PATTERNS = [
  new RegExp(String.raw`^(?:\[\s*${SITE_DOMAIN_PATTERN}\s*\]|【\s*${SITE_DOMAIN_PATTERN}\s*】)\s*@?\s*`, 'iu'),
  new RegExp(String.raw`^(?:[\w-]+@)?${SITE_DOMAIN_PATTERN}@\s*`, 'iu'),
  new RegExp(String.raw`^${SITE_DOMAIN_PATTERN}[-_]\s*`, 'iu'),
]
const TRAILING_SITE_WATERMARK_PATTERN = /[^\p{L}\p{N}_][A-Za-z0-9]{1,24}@[A-Za-z0-9]{1,24}$/u

/** 剥离已知站点/域名前缀与尾部带 @ 的发布组站点水印；剩余 @ 仍按无效文件名保护。 */
export function stripKnownSiteDecorations(input: string): string {
  let result = input.normalize('NFKC')
  for (let i = 0; i < 4; i++) {
    let next = result
    for (const pattern of LEADING_SITE_PREFIX_PATTERNS)
      next = next.replace(pattern, '')
    next = next.replace(TRAILING_SITE_WATERMARK_PATTERN, '').trimStart()
    if (next === result)
      break
    result = next
  }
  return result
}

export function normalizeFilenameStem(filename: string): string {
  return stripKnownSiteDecorations(stripVideoExtension(filename))
}

/** 仅表示季目录或附属目录的名称，回退提取剧名时跳过并继续上溯父目录 */
const SEASON_DIR_PATTERN = /^(?:season[\s._-]*\d{1,2}|s\d{1,2}|第\s*[零一二三四五六七八九十百\d]+\s*季|specials?|sp|ova|oad|extras?|bonus|特典|剧场版|花絮)$/iu

/** 无意义拍摄名、录屏名、微信导出名、行车/相机编号、纯时间戳、纯数字或纯哈希 */
const MEANINGLESS_TITLE_PATTERN = /^(?:\d{1,14}|(?:19|20)\d{2}[-_.]?(?:0[1-9]|1[0-2])[-_.]?(?:0[1-9]|[12]\d|3[01])(?:[\s._T-]+(?:[01]\d|2[0-3])[-_.:]?[0-5]\d(?:[-_.:]?[0-5]\d)?)?|(?:img|dsc|dscn|dscf|vid|pxl|mov|mvi|mts|dcim|mvimg|cimg|dji|gopr|gx\d{2}|gh\d{2}|mah\d|c\d{4}|p|clip|video|rec|recording|capture|camera|screenshot|screen[\s._-]?recording|rpreplay(?:[\s._-]?final)?|wechat|mmexport|wx_camera|lv_\d|douyin|tiktok|kuaishou|qq录屏|微信视频|录屏|屏幕录制|剪映|手机录像|行车记录|监控录像|新建文件夹|未命名|untitled|sample|test|output|movie)(?:[\d\s._:-]|at\s*\d)*|(?:share_)?[a-f\d]{16,64}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[a-z]{2,8}-\d+)$/iu

/** 影视片段剪辑/合集类文件名不代表单一作品，避免拼接内容误匹配具体影片 */
const CLIP_COMPILATION_TITLE_PATTERN = /片段剪辑|精彩片段|影视剪辑|电影剪辑|混剪|大合集|精华合集|^剪辑$/u

/** 父目录标题作为 altTitle 时，仅接受含 CJK 字符的有效片名，避免未知英文目录污染查询 */
const CJK_SCRIPT_PATTERN = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u

/** 父目录/祖目录中不代表单部作品的通用目录名（规范化去除空格/标点后比较） */
const GENERIC_PARENT_DIR_NAMES = new Set([
  '最近接收',
  '最近添加',
  '最近',
  '接收',
  '下载',
  '已下载',
  '下载中',
  '下载目录',
  '下载文件夹',
  '电影',
  '电影库',
  '影片',
  '影片库',
  '影视',
  '视频',
  '电视剧',
  '剧集',
  '剧集库',
  '动漫',
  '动画',
  '番剧',
  '综艺',
  '纪录片',
  '未分类',
  '分类',
  '其他',
  '其它',
  '默认',
  '共享',
  '共享文件夹',
  '文件',
  '文件夹',
  '新建文件夹',
  '临时',
  '待整理',
  '整理',
  '资源',
  '资源库',
  '网盘',
  '媒体库',
  '收藏',
  '收藏夹',
  '已完成',
  '完成',
  '花絮',
  '预告',
  '预告片',
  '特辑',
  '片段',
  '合集',
  'extras',
  'bonus',
  'trailer',
  'trailers',
  'featurette',
  'featurettes',
  'download',
  'downloads',
  'movie',
  'movies',
  'tv',
  'tvshows',
  'show',
  'shows',
  'video',
  'videos',
  'inbox',
  'recent',
  'newfolder',
  'temp',
  'tmp',
])

const PARENT_DIR_YEAR_PATTERN = /^(?:19|20)\d{2}年?$/u
const PARENT_TITLE_PUNCTUATION_PATTERN = /[\s·•:：\-—–_.,，。!?！？'"“”‘’()（）[\]【】《》/\\|×]+/g

/** 3–4 位经典纯数字电影名（如 1917 / 2012 / 300 / 1984 / 2046），仅当带独立发行年份或影视发行标签时放行 */
const CLASSIC_NUMERIC_TITLE_PATTERN = /^[1-9]\d{2,3}$/

/** 常见影视发行或画质硬信号，用于区分经典纯数字片名与随手编号 */
const STRONG_MEDIA_RELEASE_SIGNAL_PATTERN = /(?<![a-z\d])(?:2160p|1080[pi]|720p|4k|uhd|hdr(?:10\+?)?|dovi|dolby|hevc|avc|av1|[hx]\.?26[45]|remux|blu-?ray|bdrip|web-?dl|webrip|atmos|truehd|dts(?:-?hd)?)(?![a-z\d])/i

const QUALITY_TAG_RULES: ReadonlyArray<{ tag: string, pattern: RegExp }> = [
  { tag: '4K', pattern: /(?<![a-z\d])(?:2160p|4k|uhd)(?![a-z\d])/i },
  { tag: '1080P', pattern: /(?<![a-z\d])(?:1080[pi]|fhd)(?![a-z\d])/i },
  { tag: '720P', pattern: /(?<![a-z\d])720p(?![a-z\d])/i },
  { tag: 'HDR', pattern: /(?<![a-z\d])hdr(?:10\+?|vivid)?(?![a-z\d])/i },
  { tag: 'DV', pattern: /(?<![a-z\d])(?:dolby[\s._-]?vision|dovi|dv)(?![a-z\d])/i },
  { tag: 'HEVC', pattern: /(?<![a-z\d])(?:hevc|[hx]\.?265|ma10p)(?![a-z\d])/i },
  { tag: 'AVC', pattern: /(?<![a-z\d])(?:avc|[hx]\.?264)(?![a-z\d])/i },
  { tag: 'AV1', pattern: /(?<![a-z\d])av1(?![a-z\d])/i },
  { tag: 'REMUX', pattern: /(?<![a-z\d])remux(?![a-z\d])/i },
  { tag: 'BluRay', pattern: /(?<![a-z\d])(?:blu-?ray|bdrip|bdmv|bdr)(?![a-z\d])/i },
  { tag: 'WEB-DL', pattern: /(?<![a-z\d])(?:web-?dl|webrip|baha|amzn|nf)(?![a-z\d])/i },
  { tag: '10bit', pattern: /(?<![a-z\d])(?:10-?bit|hi10p|ma10p)(?![a-z\d])/i },
  { tag: '60FPS', pattern: /(?<![a-z\d])60fps(?![a-z\d])/i },
  { tag: 'Atmos', pattern: /(?<![a-z\d])(?:atmos|ddp?5\.1|truehd)(?![a-z\d])/i },
  { tag: 'DTS', pattern: /(?<![a-z\d])dts(?:-?hd)?(?![a-z\d])/i },
  { tag: '中字', pattern: /(?:中字|中文字幕|简繁|双语|简日|繁日|内封|内嵌|(?<![a-z\d])(?:chs|cht|gb|big5|subbed)(?![a-z\d]))/i },
  { tag: '国语', pattern: /(?:国语|国配|国粤)/u },
  { tag: '粤语', pattern: /(?:粤语|粤配|国粤)/u },
]

/** 常见动画字幕组或压制组前缀 */
const KNOWN_ANIME_GROUPS = new Set([
  'ani',
  'lolihouse',
  'lilith-raws',
  'nc-raws',
  'skymoon-raws',
  'snow-raws',
  'vcb-studio',
  'sweetsub',
  'nekomoe kissaten',
  'sakurato',
  'moozzi2',
  'reinforce',
  'kamigami',
  'dmg',
  'sumisora',
  'airota',
  'gm-team',
  'billion meta lab',
  'subsplease',
  'erai-raws',
  'horriblesubs',
  'judas',
  'ember',
  'asw',
  'commie',
  'damedesuyo',
  'mtbb',
  'yameii',
  'toonshub',
  'kawaiika-raws',
  'beatrice-raws',
  'ohys-raws',
  'leopard-raws',
  'zeroraws',
  '喵萌奶茶屋',
  '桜都字幕组',
  '樱都字幕组',
  '幻樱字幕组',
  '澄空学园',
  '华盟字幕社',
  '漫猫字幕组',
  '动漫国字幕组',
  '北宇治字幕组',
  '织梦字幕组',
  '悠哈璃羽字幕社',
  '千夏字幕组',
  '极影字幕社',
  '诸神字幕组',
  '轻之国度',
  '拨雪寻春',
  '霜庭云花sub',
  '风之圣殿',
  '天月动漫画室',
  '星空字幕组',
  '动漫先锋',
  '梦蓝字幕组',
])

const FILENAME_TECHNICAL_TAG_PATTERN = /^(?:(?:19|20)\d{2}|(?:2160|1080|720|480|540)[pi]?|4k|uhd|fhd|hdr\d*|hevc|avc|av1|[hx]\.?26[45](?:[_-].*)?|remux|bluray|blu-ray|bdrip|web-?dl|webrip|mp4|mkv|aac|ac3|ddp|flac|dts|atmos|10bit|8bit|60fps|gb|big5|chs|cht|sc|tc|简|繁|简繁|简日|繁日|简日双语|繁日双语|简繁日|中字|中文字幕|简繁字幕|简繁内封|简体内嵌|繁体内嵌|双语|国语|粤语|无删减|导演剪辑版|高码版|重制版|tmdb(?:id)?[\s:=_-]+\d+|imdb(?:id)?[\s:=_-]+tt\d+|tt\d{7,9}|douban(?:id)?[\s:=_-]+\d+)$/iu

const NON_FANSUB_BRACKET_PATTERN = FILENAME_TECHNICAL_TAG_PATTERN

const KANA_PATTERN = /[\p{Script=Hiragana}\p{Script=Katakana}]/u
const ANIME_SIGNAL_PATTERN = /字幕组|字幕社|压制组|简日|繁日|简繁日|(?<![a-z\d])(?:baha|ova|oad|tvrip|bdrip|ma10p|hi10p|raws|subsplease|lolihouse|vcb-studio)(?![a-z\d])/iu
const RELEASE_MARKER_PATTERN = /(?:^|[\s.,_([-])(?:2160p|1080[pi]|720p|480p|4k|uhd|fhd|web[- .]?dl|webrip|blu-?ray|b[dr]rip|bdmv|remux|hdtv(?:rip)?|dvdrip|x26[45]|h\.?26[45]|hevc|avc|av1|hdr(?:10\+?)?|dovi|dolby|10bit|ma10p|hi10p|aac|ac3|ddp|dts|atmos|flac|60fps|nf|amzn|dsnp|atvp|hmax|chs|cht|gb|big5|baha|subbed|中字|简繁(?:内封字幕|中字)?|简体内嵌|繁体内嵌|双语|国粤双语|国语|粤语|内封|内嵌|特效字幕|杜比视界|高帧率|高码率|无删减|未删减|导演剪辑版|加长版|重制版|修复版|4k修复|完整版|典藏版|全\d{1,3}[集话話])(?=$|[\s.,_)\]-]|[^\p{ASCII}])/iu
const TRAILING_RELEASE_GROUP_PATTERN = /-(?:chd|wiki|frds|mteam|hdsky|cmct|ntb|fgt|sparks|yts|rarbg|ctrlhd|ade|hdb|hdchina|ourbits|pter|beast|chdbits|publichd|geckos|amiable|rovers|flux|successfulcrab|playweb|c00kie)$/i

const CN_DIGIT_MAP: Record<string, number> = {
  零: 0,
  〇: 0,
  一: 1,
  二: 2,
  两: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
}

function parseChineseOrArabicNumber(raw: string): number | undefined {
  const trimmed = raw.trim()
  if (/^\d+$/.test(trimmed))
    return Number(trimmed)
  if (!trimmed)
    return undefined
  if (trimmed === '十')
    return 10
  const tenIndex = trimmed.indexOf('十')
  if (tenIndex !== -1) {
    const tens = tenIndex === 0 ? 1 : CN_DIGIT_MAP[trimmed.slice(0, tenIndex)]
    const ones = tenIndex === trimmed.length - 1 ? 0 : CN_DIGIT_MAP[trimmed.slice(tenIndex + 1)]
    if (tens !== undefined && ones !== undefined)
      return tens * 10 + ones
    return undefined
  }
  if (trimmed.length === 1 && CN_DIGIT_MAP[trimmed] !== undefined)
    return CN_DIGIT_MAP[trimmed]
  return undefined
}

function stripVideoExtension(filename: string): string {
  if (VIDEO_EXT_PATTERN.test(filename))
    return filename.replace(VIDEO_EXT_PATTERN, '')
  return filename.replace(GENERIC_EXT_PATTERN, '')
}

function stripExplicitIdMarkers(text: string): string {
  return text
    .replace(TMDB_MARKER, ' ')
    .replace(IMDB_MARKER, ' ')
    .replace(DOUBAN_MARKER, ' ')
}

export function extractQualityTags(filename: string): string[] {
  const tags: string[] = []
  for (const { tag, pattern } of QUALITY_TAG_RULES) {
    if (pattern.test(filename))
      tags.push(tag)
  }
  return tags
}

export function extractExplicitIds(
  filename: string,
  nfoTmdbIds: readonly string[] = [],
): ExplicitMediaIds | undefined {
  const tmdbSet = new Set([...filename.matchAll(TMDB_MARKER)].map(match => match[1]!).filter(id => /^[1-9]\d{0,9}$/.test(id)))
  for (const raw of nfoTmdbIds) {
    const trimmed = raw.trim()
    if (/^[1-9]\d{0,9}$/.test(trimmed))
      tmdbSet.add(trimmed)
  }
  const imdbSet = new Set([...filename.matchAll(IMDB_MARKER)].map(match => match[1]!.toLowerCase()))
  const doubanSet = new Set([...filename.matchAll(DOUBAN_MARKER)].map(match => match[1]!))

  const result: ExplicitMediaIds = {}
  if (tmdbSet.size === 1)
    result.tmdb = [...tmdbSet][0]
  if (imdbSet.size === 1)
    result.imdb = [...imdbSet][0]
  if (doubanSet.size === 1)
    result.douban = [...doubanSet][0]

  return (result.tmdb || result.imdb || result.douban) ? result : undefined
}

const EPISODE_SUFFIX_PATTERN = String.raw`(?:v\d|end|fin|fix)?`
const EPISODE_END_PATTERN = String.raw`(?=$|[\P{ASCII}\s._)\-\][])`
const EPISODE_BOUNDARY_PATTERN = new RegExp(String.raw`(?:^|[\s._[(-])(ep|e|ova|oad|sp)[\s._-]?(\d{1,4})${EPISODE_SUFFIX_PATTERN}${EPISODE_END_PATTERN}`, 'iu')
/** 紧贴标题的集数标记（如 ShowEP01 / 剧名EP01）；拉丁标题后只接受大写 E 开头的标记，避免 Sleep/Keep/Step 等词尾 ep 误判 */
const EPISODE_GLUED_CJK_PATTERN = new RegExp(String.raw`(?<=\p{Script=Han})(ep|e|ova|oad|sp)[\s._-]?(\d{1,4})${EPISODE_SUFFIX_PATTERN}${EPISODE_END_PATTERN}`, 'iu')
const EPISODE_GLUED_LATIN_PATTERN = new RegExp(String.raw`(?<=[A-Za-z])(EP|Ep|OVA|OAD|SP)[\s._-]?(\d{1,4})(?:[vV]\d|[Ee][Nn][Dd]|[Ff][Ii][Nn]|[Ff][Ii][Xx])?${EPISODE_END_PATTERN}`, 'u')
const EPISODE_GLUED_UPPER_E_PATTERN = new RegExp(String.raw`(?<=[a-z])E[\s._-]?(\d{1,4})(?:[vV]\d|[Ee][Nn][Dd]|[Ff][Ii][Nn]|[Ff][Ii][Xx])?${EPISODE_END_PATTERN}`, 'u')

function isPlausibleEpisodeNumber(num: number): boolean {
  if (!Number.isInteger(num) || num < 0 || num > 1999)
    return false
  // 排除常见年份与分辨率/编码误判
  if (num >= 1900 && num <= 2099)
    return false
  if (num === 264 || num === 265 || num === 480 || num === 720 || num === 1080 || num === 2160)
    return false
  return true
}

/** 提取季号与集号及其在 stem 中的起始位置 */
export function extractEpisodeInfo(stem: string): EpisodeParseResult | undefined {
  /** 1. S01E02 / S1.E2 / S01_E02-E03 */
  const sxe = stem.match(/(?:^|[^a-z\d])s(\d{1,2})[\s._-]*e(\d{1,4})(?![a-z\d])/i)
  if (sxe && sxe.index !== undefined) {
    return {
      season: Number(sxe[1]),
      episode: Number(sxe[2]),
      matchIndex: sxe.index,
      isBracketEpisode: false,
    }
  }

  /** 2. 1x02 / 01x12 */
  const xEp = stem.match(/(?:^|[^a-z\d])(\d{1,2})x(\d{1,3})(?![a-z\d])/i)
  if (xEp && xEp.index !== undefined) {
    return {
      season: Number(xEp[1]),
      episode: Number(xEp[2]),
      matchIndex: xEp.index,
      isBracketEpisode: false,
    }
  }

  /** 3. 第1季第02集 / 第01季 第02话 */
  const cnSeasonEp = stem.match(/第\s*([零〇一二两三四五六七八九十\d]+)\s*季[\s._-]*第\s*([零〇一二两三四五六七八九十\d]+)\s*[集话話回]/u)
  if (cnSeasonEp && cnSeasonEp.index !== undefined) {
    const season = parseChineseOrArabicNumber(cnSeasonEp[1]!)
    const episode = parseChineseOrArabicNumber(cnSeasonEp[2]!)
    if (season !== undefined && episode !== undefined) {
      return {
        season,
        episode,
        matchIndex: cnSeasonEp.index,
        isBracketEpisode: false,
      }
    }
  }

  /** 3b. 第3季01 / 第三季03：季标记后紧贴或分隔的纯数字集号 */
  const cnSeasonAttachedEp = stem.match(/第\s*([零〇一二两三四五六七八九十\d]+)\s*季[\s._-]*(?:第\s*)?(\d{1,3})[集话話回]?(?=$|[\s._-])/u)
  if (cnSeasonAttachedEp && cnSeasonAttachedEp.index !== undefined) {
    const season = parseChineseOrArabicNumber(cnSeasonAttachedEp[1]!)
    const episode = Number(cnSeasonAttachedEp[2])
    if (season !== undefined && episode >= 1 && isPlausibleEpisodeNumber(episode)) {
      return {
        season,
        episode,
        matchIndex: cnSeasonAttachedEp.index,
        isBracketEpisode: false,
      }
    }
  }

  /** 4. 第02集 / 第02话 / 无"第"字的 "02集" / "02话"（排除 "全46集" 与 "12回合"） */
  const cnEp = stem.match(/第\s*(\d{1,4}|[零〇一二两三四五六七八九十]{1,3})\s*[集话話回](?=$|[^\p{L}\p{N}])/u)
    ?? stem.match(/(?:^|[\s._[(-])(\d{1,4})\s*[集话話回](?=$|[^\p{L}\p{N}])/u)
  if (cnEp && cnEp.index !== undefined) {
    const episode = parseChineseOrArabicNumber(cnEp[1]!)
    if (episode !== undefined && isPlausibleEpisodeNumber(episode)) {
      const seasonMatch = stem.match(/第\s*([零〇一二两三四五六七八九十\d]+)\s*季/u)
        ?? stem.match(/(?:^|[^a-z\d])(?:s|season[\s._-]*)(\d{1,2})(?![a-z\d])/i)
      const season = seasonMatch ? parseChineseOrArabicNumber(seasonMatch[1]!) : undefined
      return {
        season,
        episode,
        matchIndex: Math.min(cnEp.index, seasonMatch?.index ?? cnEp.index),
        isBracketEpisode: false,
      }
    }
  }

  /** 5. EP01 / E01 / OVA01 / OAD01 / SP01（排除独立词中嵌套）以及紧贴标题的 EP01/EP01-02 变体；无季标记的 EPxx 默认第 1 季 */
  const epBoundary = stem.match(EPISODE_BOUNDARY_PATTERN)
  let epMatch: { marker: string, digits: string, index: number } | undefined
  if (epBoundary && epBoundary.index !== undefined) {
    epMatch = { marker: (epBoundary[1] ?? '').toLowerCase(), digits: epBoundary[2]!, index: epBoundary.index }
  }
  else {
    const cjkGlued = stem.match(EPISODE_GLUED_CJK_PATTERN)
    const latinGlued = cjkGlued ?? stem.match(EPISODE_GLUED_LATIN_PATTERN)
    if (cjkGlued && cjkGlued.index !== undefined) {
      epMatch = { marker: (cjkGlued[1] ?? '').toLowerCase(), digits: cjkGlued[2]!, index: cjkGlued.index }
    }
    else if (latinGlued && latinGlued.index !== undefined) {
      epMatch = { marker: (latinGlued[1] ?? '').toLowerCase(), digits: latinGlued[2]!, index: latinGlued.index }
    }
    else {
      const upperE = stem.match(EPISODE_GLUED_UPPER_E_PATTERN)
      if (upperE && upperE.index !== undefined)
        epMatch = { marker: 'e', digits: upperE[1]!, index: upperE.index }
    }
  }
  if (epMatch) {
    const episode = Number(epMatch.digits)
    if (isPlausibleEpisodeNumber(episode)) {
      const seasonMatch = stem.match(/(?:^|[^a-z\d])(?:s|season[\s._-]*)(\d{1,2})(?![a-z\d])/i)
        ?? stem.match(/第\s*([零〇一二两三四五六七八九十\d]+)\s*季/u)
      const season = seasonMatch
        ? parseChineseOrArabicNumber(seasonMatch[1]!)
        : (epMatch.marker === 'ep' ? 1 : undefined)
      return {
        season,
        episode,
        matchIndex: Math.min(epMatch.index, seasonMatch?.index ?? epMatch.index),
        isBracketEpisode: false,
      }
    }
  }

  /** 6. 动画常见方括号集数：[01] / [01v2] / [12END] / [12Fin] / 【01】；无季标记默认第 1 季 */
  const bracketEp = stem.match(/(?:\[|【)\s*(\d{2,3})(?:v\d|[\s._-]?(?:end|fin|fix))?\s*(?:\]|】)/iu)
  if (bracketEp && bracketEp.index !== undefined) {
    const episode = Number(bracketEp[1])
    if (isPlausibleEpisodeNumber(episode)) {
      const seasonMatch = stem.match(/(?:^|[^a-z\d])(?:s|season[\s._-]*)(\d{1,2})(?![a-z\d])/i)
        ?? stem.match(/第\s*([零〇一二两三四五六七八九十\d]+)\s*季/u)
      const season = seasonMatch ? parseChineseOrArabicNumber(seasonMatch[1]!) : 1
      return {
        season,
        episode,
        matchIndex: Math.min(bracketEp.index, seasonMatch?.index ?? bracketEp.index),
        isBracketEpisode: true,
      }
    }
  }

  /** 7. 动画常见破折号集数："葬送的芙莉莲 - 01 [1080P]" / "Frieren - 01v2 (WEB)" / "片名 - 12 END" */
  const dashEp = stem.match(/\s+-\s+(\d{2,3})(?:v\d|[\s._-]?(?:end|fin))?(?=$|[\s[(【])/iu)
  if (dashEp && dashEp.index !== undefined) {
    const episode = Number(dashEp[1])
    if (isPlausibleEpisodeNumber(episode)) {
      const seasonMatch = stem.match(/(?:^|[^a-z\d])(?:s|season[\s._-]*)(\d{1,2})(?![a-z\d])/i)
        ?? stem.match(/第\s*([零〇一二两三四五六七八九十\d]+)\s*季/u)
      const season = seasonMatch ? parseChineseOrArabicNumber(seasonMatch[1]!) : undefined
      return {
        season,
        episode,
        matchIndex: Math.min(dashEp.index, seasonMatch?.index ?? dashEp.index),
        isBracketEpisode: true,
      }
    }
  }

  /** 8. 仅带季标记：S01 / Season 1 / 第1季 */
  const seasonOnly = stem.match(/(?:^|[^a-z\d])(?:s(\d{1,2})|season[\s._-]*(\d{1,2}))(?![a-z\d])/i)
    ?? stem.match(/第\s*([零〇一二两三四五六七八九十\d]+)\s*季/u)
  if (seasonOnly && seasonOnly.index !== undefined) {
    const season = parseChineseOrArabicNumber(seasonOnly[1] ?? seasonOnly[2] ?? '')
    if (season !== undefined && season >= 1 && season <= 50) {
      return {
        season,
        matchIndex: seasonOnly.index,
        isBracketEpisode: false,
      }
    }
  }

  /** 9. "1 (1)" / "1（8）" 形式的季+括号集号（常见于站点前缀剥离后的批量下载文件） */
  const numberedBracketEp = stem.trim().match(/^(\d{1,2})\s*[（(](\d{1,3})[)）]$/u)
  if (numberedBracketEp) {
    const season = Number(numberedBracketEp[1])
    const episode = Number(numberedBracketEp[2])
    if (season >= 1 && season <= 50 && isPlausibleEpisodeNumber(episode))
      return { season, episode, matchIndex: 0, isBracketEpisode: false }
  }

  /** 10. 纯数字集数文件名（如 "01" / "12"，仅作为裸集号，需父目录回退剧名） */
  const bareNumber = stem.trim().match(/^(\d{1,3})$/)
  if (bareNumber) {
    const episode = Number(bareNumber[1])
    if (episode >= 1 && episode <= 500) {
      return {
        episode,
        matchIndex: 0,
        isBracketEpisode: false,
      }
    }
  }

  return undefined
}

function hasFansubPrefix(stem: string): { isKnownGroup: boolean, isFansubLike: boolean } {
  const match = stem.trim().match(/^(?:\[([^\]]{1,40})\]|【([^】]{1,40})】)/u)
  if (!match)
    return { isKnownGroup: false, isFansubLike: false }
  const tag = (match[1] ?? match[2] ?? '').trim()
  if (!tag || NON_FANSUB_BRACKET_PATTERN.test(tag))
    return { isKnownGroup: false, isFansubLike: false }
  const normalized = tag.toLowerCase()
  if (KNOWN_ANIME_GROUPS.has(normalized))
    return { isKnownGroup: true, isFansubLike: true }
  if (/字幕|sub|raws|studio|team|压制|动漫|动画/i.test(tag))
    return { isKnownGroup: true, isFansubLike: true }
  // 泛化字幕组标签（非纯数字、非域名、长度合理）
  if (!/^\d+$/.test(tag) && !/\.(?:com|net|org|cc|tv|me|cn)$/i.test(tag))
    return { isKnownGroup: false, isFansubLike: true }
  return { isKnownGroup: false, isFansubLike: false }
}

function isLikelyFansubGroupTag(tag: string): boolean {
  const trimmed = tag.trim()
  if (!trimmed || FILENAME_TECHNICAL_TAG_PATTERN.test(trimmed))
    return false
  if (KNOWN_ANIME_GROUPS.has(trimmed.toLowerCase()))
    return true
  if (/字幕|sub|raws|studio|team|压制|动漫|动画|fansub|组$|社$|屋$/i.test(trimmed))
    return true
  return /^[a-z][\w.-]{1,24}$/i.test(trimmed)
}

function isLikelyAnime(stem: string, episodeInfo?: EpisodeParseResult): boolean {
  const { isKnownGroup, isFansubLike } = hasFansubPrefix(stem)
  if (isKnownGroup)
    return true
  if (KANA_PATTERN.test(stem))
    return true
  if (ANIME_SIGNAL_PATTERN.test(stem))
    return true
  if (isFansubLike && (episodeInfo?.isBracketEpisode || episodeInfo?.episode !== undefined))
    return true
  return false
}

function extractSeasonFromDirName(dirName: string): number | undefined {
  const sMatch = dirName.trim().match(/^(?:season[\s._-]*|s)(\d{1,2})$/i)
  if (sMatch)
    return Number(sMatch[1])
  const cnMatch = dirName.trim().match(/^第\s*([零〇一二两三四五六七八九十\d]+)\s*季$/u)
  if (cnMatch)
    return parseChineseOrArabicNumber(cnMatch[1]!)
  return undefined
}

interface ExtractedTitleFields {
  title?: string
  altTitle?: string
  year?: number
}

const HAN_SCRIPT_PATTERN = /\p{Script=Han}/u
const CYRILLIC_SCRIPT_PATTERN = /\p{Script=Cyrillic}/u
const LATIN_SCRIPT_PATTERN = /\p{Script=Latin}/u
const LATIN_TITLE_LIKE_PATTERN = /^[\p{Script=Latin}\d\s'":,&+!?.×·\-–—]+$/u

function chooseTitleSides(first: string, second: string): { title: string, altTitle?: string } | undefined {
  const left = first.trim()
  const right = second.trim()
  if (!left || !right || left.toLowerCase() === right.toLowerCase())
    return undefined
  const leftHasHan = HAN_SCRIPT_PATTERN.test(left)
  const rightHasHan = HAN_SCRIPT_PATTERN.test(right)
  if (leftHasHan && !rightHasHan)
    return { title: left, altTitle: right }
  if (!leftHasHan && rightHasHan)
    return { title: right, altTitle: left }
  const leftHasCyrillic = CYRILLIC_SCRIPT_PATTERN.test(left)
  const rightHasCyrillic = CYRILLIC_SCRIPT_PATTERN.test(right)
  if (leftHasCyrillic && !rightHasCyrillic && LATIN_SCRIPT_PATTERN.test(right))
    return { title: right, altTitle: left }
  if (!leftHasCyrillic && rightHasCyrillic && LATIN_SCRIPT_PATTERN.test(left))
    return { title: left, altTitle: right }
  return { title: left, altTitle: right }
}

function isLikelyReleaseGroupToken(value: string): boolean {
  return /^(?:\d{2,4}[a-z]{1,5}|[a-z]{1,5}\d{2,4})$/i.test(value)
}

function cleanTitlePart(value: string): string {
  return value.trim().replace(/^[-–—\s]+|[-–—\s]+$/gu, '')
}

function isCrossScriptPair(left: string, right: string): boolean {
  const leftHan = HAN_SCRIPT_PATTERN.test(left)
  const rightHan = HAN_SCRIPT_PATTERN.test(right)
  const leftLatin = LATIN_SCRIPT_PATTERN.test(left)
  const rightLatin = LATIN_SCRIPT_PATTERN.test(right)
  const leftCyrillic = CYRILLIC_SCRIPT_PATTERN.test(left)
  const rightCyrillic = CYRILLIC_SCRIPT_PATTERN.test(right)
  const leftPureHan = leftHan && !leftLatin && !leftCyrillic
  const rightPureHan = rightHan && !rightLatin && !rightCyrillic
  const leftPureCyrillic = leftCyrillic && !leftLatin && !leftHan
  const rightPureCyrillic = rightCyrillic && !rightLatin && !rightHan
  return (leftPureHan && !rightHan)
    || (rightPureHan && !leftHan)
    || (leftPureCyrillic && !rightCyrillic)
    || (rightPureCyrillic && !leftCyrillic)
}

function splitBilingualTitle(cleaned: string): { title: string, altTitle?: string } {
  /** 形式 1: "葬送的芙莉莲 / Sousou no Frieren" 或 "流浪地球 ／ The Wandering Earth" */
  const slashParts = cleaned.split(/\s*[/／｜|]\s*/).map(part => part.trim()).filter(Boolean)
  if (slashParts.length >= 2) {
    const chosen = chooseTitleSides(slashParts[0]!, slashParts[1]!)
    if (chosen)
      return chosen
  }

  /** 形式 2: 破折号连接的双语标题，如 "Малена--Malèna" / "Title — Alt" */
  const dashParts = cleaned.split(/\s*(?:-{2,}|[—–])\s*/u).map(cleanTitlePart).filter(Boolean)
  if (dashParts.length >= 2) {
    const chosen = chooseTitleSides(dashParts[0]!, dashParts[1]!)
    if (chosen)
      return chosen
  }

  /** 形式 2b: 空格连接的单破折号双语标题（如 "Название - Title" / "片名 - English Title"），仅跨语种拆分，避免拆开英文副标题 */
  const spacedDashParts = cleaned.split(/\s+[-—–]\s+/u).map(cleanTitlePart).filter(Boolean)
  if (spacedDashParts.length >= 2 && isCrossScriptPair(spacedDashParts[0]!, spacedDashParts[1]!)) {
    const chosen = chooseTitleSides(spacedDashParts[0]!, spacedDashParts[1]!)
    if (chosen)
      return chosen
  }

  /** 形式 3: "雾港来信 Mist Harbor" / "3D肉蒲团之极乐宝鉴 3-D Sex and Zen" / "47BT 纯真时代" */
  const tokens = cleaned.split(/\s+/u)
  for (let index = 1; index < tokens.length; index++) {
    const left = tokens.slice(0, index).join(' ').trim()
    const right = tokens.slice(index).join(' ').trim()
    if (!left || !right)
      continue
    const leftHasHan = HAN_SCRIPT_PATTERN.test(left)
    const rightHasHan = HAN_SCRIPT_PATTERN.test(right)
    if (leftHasHan && !rightHasHan && LATIN_SCRIPT_PATTERN.test(right) && LATIN_TITLE_LIKE_PATTERN.test(right))
      return { title: left, altTitle: right }
    if (!leftHasHan && rightHasHan && !LATIN_SCRIPT_PATTERN.test(right) && LATIN_TITLE_LIKE_PATTERN.test(left))
      return isLikelyReleaseGroupToken(left) ? { title: right } : { title: right, altTitle: left }
  }

  return { title: cleaned }
}

function cleanTitleFromText(rawText: string, cutIndex?: number): ExtractedTitleFields {
  const normalized = stripExplicitIdMarkers(stripKnownSiteDecorations(rawText)).normalize('NFKC')

  /** 开头年份 + 中文片名（如 "1991_情事"、"1997_泰坦尼克号"），把年份视作发行年份而非片名本身 */
  let year: number | undefined
  let leadingYearCut = 0
  const leadingYearMatch = normalized.match(/^((?:19|20)\d{2})[\s._-]+(?=\p{Script=Han})/u)
  if (leadingYearMatch) {
    const candidateYear = Number(leadingYearMatch[1])
    if (candidateYear >= 1900 && candidateYear <= 2035) {
      year = candidateYear
      leadingYearCut = leadingYearMatch[0].length
    }
  }

  const body = normalized.slice(leadingYearCut)
  const effectiveCutIndex = cutIndex !== undefined && cutIndex >= 0
    ? Math.max(0, cutIndex - leadingYearCut)
    : undefined

  /** 再提取正文年份（排除片名内置年份：如 "1917.2019" 开头、或 "请回答1988.Reply.1988" 与前文中文片名尾数重复的年份） */
  let yearIndex: number | undefined
  let yearMatchedPrefix = ''
  const yearRegex = /(?:^|[\s.,_([-])((?:19|20)\d{2})(?=$|[\s.,_)\]-])/g
  const releaseMarkerIndex = body.match(RELEASE_MARKER_PATTERN)?.index ?? body.length
  for (const match of body.matchAll(yearRegex)) {
    const candidateStr = match[1]!
    const candidateYear = Number(candidateStr)
    if (candidateYear < 1900 || candidateYear > 2099)
      continue
    const idx = match.index ?? 0
    // 若年份在字符串最开头（如 "1917.2019.1080p"），先继续向后找真正的发行年份
    if (idx === 0)
      continue
    /** 画质/发布标签之后的数字不属于发行年份 */
    if (idx >= releaseMarkerIndex)
      continue
    /** 若前文片名本身已自带同一个 4 位数字（如 "请回答1988.Reply.1988"、"银翼杀手2049.Blade.Runner.2049.2017"），跳过副标题重复数字 */
    const beforeCandidate = body.slice(0, idx)
    if (beforeCandidate.includes(candidateStr))
      continue
    /** 若该 4 位数字紧接日期月日（如 "2025-01-01"），说明是录屏/拍摄日期而非发行年份 */
    const afterCandidate = body.slice(idx + match[0].length)
    if (/^[-_.]?(?:0[1-9]|1[0-2])[-_.]?(?:0[1-9]|[12]\d|3[01])(?=$|\D)/.test(afterCandidate))
      continue
    /** 取画质标签前最后一个年份作为发行年（如 "The Story of 1984.1998.BluRay" 取 1998，片名保留 1984） */
    year = candidateYear
    yearIndex = idx
    yearMatchedPrefix = match[0]
  }

  /** 紧贴中文片名的末尾年份（如 "外出2005" / "外出2005.1080p"），避免无分隔符时整段当片名 */
  if (year === undefined) {
    const attachedYearMatch = /(?<=\p{Script=Han})((?:19|20)\d{2})(?=$|[\s._-]*(?:2160p|1080[pi]|720p|480p|4k|uhd|blu-?ray|bdrip|web-?dl|webrip|remux|hdtv|x26[45]|hevc|avc|aac|ac3|ddp|dts|atmos|flac)(?:[\s._-]|$))/iu.exec(body)
    if (attachedYearMatch) {
      const candidateYear = Number(attachedYearMatch[1])
      if (candidateYear >= 1900 && candidateYear <= 2030) {
        year = candidateYear
        yearIndex = attachedYearMatch.index
      }
    }
  }

  /** 确定截断位置：取 cutIndex（季集标记位置）和 yearIndex 中较早的有效位置 */
  let sliceEnd = body.length
  if (effectiveCutIndex !== undefined && effectiveCutIndex >= 0 && effectiveCutIndex < sliceEnd)
    sliceEnd = effectiveCutIndex
  if (yearIndex !== undefined && yearIndex > 0 && yearIndex < sliceEnd)
    sliceEnd = yearIndex

  let prefix = body.slice(0, sliceEnd)

  /** 去掉紧邻中文片名的发布组字母数字前缀（如 "AB12-片名" / "AB12.片名"） */
  prefix = prefix.replace(/^(?:[A-Za-z]{1,5}\d{1,4}|\d{2,4}[A-Za-z]{1,5})[\s._-]+(?=\p{Script=Han})/u, '')

  /** 去掉画质/压制信息后缀 */
  const releaseMatch = prefix.match(RELEASE_MARKER_PATTERN)
  const commaSeparated = yearMatchedPrefix.startsWith(',') || Boolean(releaseMatch?.[0].startsWith(','))
  if (releaseMatch?.index !== undefined && releaseMatch.index > 0)
    prefix = prefix.slice(0, releaseMatch.index)

  /** 若整个前缀是纯括号包裹的片名（如 "[ANi] [葬送的芙莉莲]"），先去掉前置字幕组括号，但保留方括号中的片名仅当剩余为空 */
  const withoutBrackets = prefix.replace(/\[[^\]]*\]|【[^】]*】/g, ' ').replace(/[[【\]】]/gu, ' ')
  let cleaned = withoutBrackets
    .replace(/\(\s*\)|（\s*）/g, ' ')
    .replace(commaSeparated ? /[.,_]+/g : /[._]+/g, ' ')
    .replace(TRAILING_RELEASE_GROUP_PATTERN, '')
    .replace(/[\s-]+$/g, '')
    .replace(/^[\s-]+/g, '')
    .replace(/\s+/g, ' ')
    .trim()

  // 兜底：若去掉所有方括号后为空，从方括号内容中挑选片名（如 "[字幕组][葬送的芙莉莲][01]" / "[Comicat][Kuzu no Honkai][BDRIP][01]"）
  if (!cleaned) {
    const bracketTexts = [...prefix.matchAll(/\[([^\]]+)\]|【([^】]+)】/gu)]
      .map(m => (m[1] ?? m[2] ?? '').trim())
      .filter(Boolean)
    const candidates = bracketTexts.filter((item) => {
      if (FILENAME_TECHNICAL_TAG_PATTERN.test(item))
        return false
      if (/^\d{1,3}(?:v\d)?$/i.test(item))
        return false
      if (/字幕组|字幕社|raws|studio|sub/i.test(item))
        return false
      return true
    })
    let candidate = candidates[0]
    if (candidate && candidates.length >= 2 && isLikelyFansubGroupTag(candidate))
      candidate = candidates[1]
    if (candidate) {
      cleaned = candidate
        .replace(/[._]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
    }
  }

  // 去除尾部孤立季标记（如 "庆余年 第一季" -> 保留或剥离 "第1季" 视情况：季号已单独提取时剥离）
  cleaned = cleaned
    .replace(/(?:\s+|^)(?:season[\s._-]*\d{1,2}|s\d{1,2}|第\s*[零〇一二两三四五六七八九十\d]+\s*季)$/iu, '')
    .replace(TRAILING_RELEASE_GROUP_PATTERN, '')
    .replace(/[\s-]+$/g, '')
    .trim()

  const isProtectedNumericTitle = CLASSIC_NUMERIC_TITLE_PATTERN.test(cleaned)
    && (
      (year !== undefined && String(year) !== cleaned)
      || STRONG_MEDIA_RELEASE_SIGNAL_PATTERN.test(normalized)
    )

  if (!cleaned || cleaned.length > 100 || CLIP_COMPILATION_TITLE_PATTERN.test(cleaned) || (!isProtectedNumericTitle && MEANINGLESS_TITLE_PATTERN.test(cleaned)))
    return { year }

  const split = splitBilingualTitle(cleaned)
  let title = split.title
  let altTitle = split.altTitle
  const isProtectedPrimaryNumeric = CLASSIC_NUMERIC_TITLE_PATTERN.test(title)
    && (
      (year !== undefined && String(year) !== title)
      || STRONG_MEDIA_RELEASE_SIGNAL_PATTERN.test(normalized)
    )
  /** 主标题为剪辑/通用词或无意义词时，若副标题是有效片名则回退到副标题，避免只命中 altTitle 时丢失片名 */
  if (title && altTitle && (CLIP_COMPILATION_TITLE_PATTERN.test(title) || (!isProtectedPrimaryNumeric && MEANINGLESS_TITLE_PATTERN.test(title)))) {
    const altProtected = CLASSIC_NUMERIC_TITLE_PATTERN.test(altTitle)
      && ((year !== undefined && String(year) !== altTitle) || STRONG_MEDIA_RELEASE_SIGNAL_PATTERN.test(normalized))
    if (!CLIP_COMPILATION_TITLE_PATTERN.test(altTitle) && (altProtected || !MEANINGLESS_TITLE_PATTERN.test(altTitle))) {
      title = altTitle
      altTitle = undefined
    }
  }
  const isProtectedFinalTitle = CLASSIC_NUMERIC_TITLE_PATTERN.test(title)
    && (
      (year !== undefined && String(year) !== title)
      || STRONG_MEDIA_RELEASE_SIGNAL_PATTERN.test(normalized)
    )
  if (!title || CLIP_COMPILATION_TITLE_PATTERN.test(title) || (!isProtectedFinalTitle && MEANINGLESS_TITLE_PATTERN.test(title)))
    return { year }

  return { title, altTitle, year }
}

function normalizeParentTitleForCompare(text: string): string {
  return text.normalize('NFKC').toLowerCase().replace(PARENT_TITLE_PUNCTUATION_PATTERN, '').trim()
}

function isGenericParentDirectoryTitle(title: string): boolean {
  const normalized = title.normalize('NFKC').trim().toLowerCase()
  const compact = normalized.replace(/[\s._\-/\\]+/u, '')
  if (GENERIC_PARENT_DIR_NAMES.has(compact))
    return true
  const tokens = normalized.split(/[\s._\-/\\]+/u).filter(Boolean)
  return tokens.length > 1 && tokens.every(token => GENERIC_PARENT_DIR_NAMES.has(token))
}

/** 文件名已有有效标题时，判断父目录标题是否可作为互补的 CJK altTitle 注入查询。 */
function isUsableParentAltTitle(parentTitle: string, currentTitle: string): boolean {
  const trimmed = parentTitle.trim()
  if (!trimmed || trimmed.length < 2 || trimmed.length > 100)
    return false
  if (!CJK_SCRIPT_PATTERN.test(trimmed) || PARENT_DIR_YEAR_PATTERN.test(trimmed))
    return false
  if (SEASON_DIR_PATTERN.test(trimmed))
    return false
  if (CLIP_COMPILATION_TITLE_PATTERN.test(trimmed) || MEANINGLESS_TITLE_PATTERN.test(trimmed))
    return false
  if (isGenericParentDirectoryTitle(trimmed))
    return false
  const parentNorm = normalizeParentTitleForCompare(trimmed)
  const currentNorm = normalizeParentTitleForCompare(currentTitle)
  if (!parentNorm || !currentNorm || parentNorm === currentNorm)
    return false
  return true
}

function collectParentDirs(options?: MediaContextOptions): string[] {
  const dirs: string[] = []
  if (options?.parentDirName?.trim())
    dirs.push(options.parentDirName.trim())
  if (options?.parentDirNames?.length) {
    for (const dir of options.parentDirNames) {
      const trimmed = dir.trim()
      if (trimmed && !dirs.includes(trimmed))
        dirs.push(trimmed)
    }
  }
  return dirs
}

interface ParentDirectoryContext {
  title?: string
  altTitle?: string
  year?: number
  season?: number
}

/** 提取父/祖目录中的剧名、年份与季号：跳过纯季目录，继续上溯以补齐年份与标题。 */
function extractParentDirectoryContext(dirs: readonly string[]): ParentDirectoryContext {
  let inheritedSeason: number | undefined
  let title: string | undefined
  let altTitle: string | undefined
  let year: number | undefined
  for (const dir of dirs) {
    const trimmed = stripKnownSiteDecorations(dir.trim())
    if (!trimmed)
      continue
    if (SEASON_DIR_PATTERN.test(trimmed)) {
      inheritedSeason ??= extractSeasonFromDirName(trimmed)
      continue
    }
    const epInDir = extractEpisodeInfo(trimmed)
    if (epInDir?.season !== undefined)
      inheritedSeason ??= epInDir.season
    const extracted = cleanTitleFromText(trimmed, epInDir?.matchIndex)
    if (year === undefined && extracted.year !== undefined)
      year = extracted.year
    if (!title && extracted.title) {
      title = extracted.title
      altTitle = extracted.altTitle
    }
  }
  return { title, altTitle, year, season: inheritedSeason }
}

/** 文件名是否显式声明了季号；EP01/方括号集数默认第 1 季可被父目录季号覆盖。 */
function hasExplicitSeasonMarker(stem: string): boolean {
  return /(?:^|[^a-z\d])(?:s\d{1,2}(?![a-z\d])|season[\s._-]*\d{1,2})/i.test(stem)
    || /(?:^|[^a-z\d])\d{1,2}x\d{1,3}(?![a-z\d])/i.test(stem)
    || /第\s*[零〇一二两三四五六七八九十\d]+\s*季/u.test(stem)
}

export interface ParseMediaIdentityOptions extends MediaContextOptions {
  /** 已识别的番号（由 identifyMedia 传入，避免重复解析） */
  javCode?: string
  /** 严格模式下是否出现番号歧义 */
  codeAmbiguous?: boolean
  /** 识别模式 */
  mode?: 'lenient' | 'strict'
}

/**
 * 四分类统一媒体识别引擎：
 * 输出 jav_code / movie / tv_episode / anime / unknown 及片名、副标题、年份、季集、显式 ID、画质标签与置信度。
 */
export function parseMediaIdentity(
  filename: string,
  options: ParseMediaIdentityOptions = {},
): ParsedMediaIdentity {
  const qualityTags = extractQualityTags(filename)
  const explicitIds = extractExplicitIds(filename, options.nfoTmdbIds)

  // 拒绝反斜杠、控制字符、路径遍历与文件路径斜杠（允许双语片名中两侧带空格的 " / "）
  if (!filename || /[\\\p{Cc}]/u.test(filename) || /(?:^|\/)\.\.(?:\/|$)/.test(filename) || /^\/|\/$|\S\/|\/\S/.test(filename)) {
    return {
      category: 'unknown',
      explicitIds,
      qualityTags,
      confidence: 'low',
    }
  }

  const stem = normalizeFilenameStem(filename)

  /** 无意义录屏/相机/纯时间戳整文件名早拦截（排除 1–3 位裸集号如 01.mkv 以支持父目录回退，排除明确番号格式） */
  const trimmedStem = stem.trim()
  if (
    trimmedStem
    && !/^\d{1,3}$/.test(trimmedStem)
    && !/^[a-z]{2,8}-\d+$/i.test(trimmedStem)
    && MEANINGLESS_TITLE_PATTERN.test(trimmedStem)
    && !explicitIds
    && !STRONG_MEDIA_RELEASE_SIGNAL_PATTERN.test(stem)
  ) {
    return {
      category: 'unknown',
      qualityTags,
      confidence: 'low',
    }
  }
  const episodeInfo = extractEpisodeInfo(stem)
  const javCode = 'javCode' in options
    ? options.javCode
    : (options.codeAmbiguous ? undefined : (getAvNumber(stripExplicitIdMarkers(stem)) ?? undefined))

  // 1. 番号类（无歧义且非明确季集，如 ABC-123.mp4；而 ABC-123.S01E02.mp4 在严格模式下 codeAmbiguous=true）
  if (javCode && !options.codeAmbiguous && !episodeInfo) {
    return {
      category: 'jav_code',
      javCode,
      explicitIds,
      qualityTags,
      confidence: 'high',
    }
  }

  // 严格模式下存在番号歧义（多番号或番号+季集冲突），判为 unknown，不误打常规影视源
  if (options.codeAmbiguous) {
    return {
      category: 'unknown',
      explicitIds,
      qualityTags,
      confidence: 'low',
    }
  }

  // 剥离已知站点/水印前缀后仍含 @ 且不是番号（如 演示@站点.mp4）按无效文件名处理
  if (/@/.test(stem) && !explicitIds) {
    return {
      category: 'unknown',
      qualityTags,
      confidence: 'low',
    }
  }

  const animeSignal = isLikelyAnime(stem, episodeInfo)
  const extracted = cleanTitleFromText(stem, episodeInfo?.matchIndex)
  let title = extracted.title
  let altTitle = extracted.altTitle
  let year = extracted.year
  let season = episodeInfo?.season
  const episode = episodeInfo?.episode

  /** 从父/祖目录补齐年份、季号；若文件名未提取出剧名（如 S01E01.mkv / 01.mkv / EP03.mp4），再从父目录回退提取剧名 */
  const parentDirs = collectParentDirs(options)
  const parentContext = parentDirs.length ? extractParentDirectoryContext(parentDirs) : {}
  if (year === undefined && parentContext.year !== undefined)
    year = parentContext.year
  if (season === undefined)
    season = parentContext.season
  else if (!hasExplicitSeasonMarker(stem) && parentContext.season !== undefined)
    season = parentContext.season

  let usedParentFallback = false
  if (!title && parentContext.title) {
    title = parentContext.title
    altTitle ??= parentContext.altTitle
    usedParentFallback = true
  }
  else if (!altTitle && title && parentContext.title && isUsableParentAltTitle(parentContext.title, title)) {
    // 文件名是拉丁/ASCII 标题而父目录是中文片名时（如 TianDaoEP01.mkv + 天道 (2006)），保留原查询并补充中文 altTitle
    altTitle = parentContext.title
  }

  // 若仍无有效片名且无显式外部 ID → unknown（0 网络请求）
  if (!title && !explicitIds) {
    return {
      category: 'unknown',
      season,
      episode,
      qualityTags,
      confidence: 'low',
    }
  }

  // 2. 动画类
  if (animeSignal && (episodeInfo || title || explicitIds)) {
    const confidence: MediaConfidence = explicitIds || (title && (year !== undefined || episode !== undefined))
      ? 'high'
      : 'medium'
    return {
      category: 'anime',
      title,
      altTitle,
      year,
      season,
      episode,
      explicitIds,
      qualityTags,
      confidence,
    }
  }

  // 3. 剧集类（解除 EPISODE_PATTERN 拦截）
  if (episodeInfo && (title || explicitIds)) {
    const confidence: MediaConfidence = explicitIds || (title && (year !== undefined || season !== undefined || episode !== undefined))
      ? (usedParentFallback && year === undefined ? 'medium' : 'high')
      : 'medium'
    return {
      category: 'tv_episode',
      title,
      altTitle,
      year,
      season,
      episode,
      explicitIds,
      qualityTags,
      confidence,
    }
  }

  /** 4. 常规电影类 */
  const confidence: MediaConfidence = explicitIds || year !== undefined
    ? 'high'
    : (title && title.length >= 2 ? 'medium' : 'low')
  return {
    category: 'movie',
    title,
    altTitle,
    year,
    explicitIds,
    qualityTags,
    confidence,
  }
}
