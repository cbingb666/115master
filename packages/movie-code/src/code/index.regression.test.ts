import { describe, expect, it } from 'vitest'
import { areMovieCodesEquivalent, getAvNumber } from './index.ts'
import { cleanFilename } from './mediaMetadata.ts'

describe('文件名清理与候选优先级', () => {
  it('只从域名首段开始匹配，并处理长文件名', () => {
    const prefix = 'a'.repeat(50000)
    expect(cleanFilename(prefix)).toBe(prefix)
    expect(cleanFilename(`.${prefix}.example.com ABC-123.mp4`)).toBe('.  ABC-123')
  })

  it.each([
    { scenario: '快捷方式即使含有番号也不识别', filename: 'ABC-123.URL', expected: null },
    { scenario: '域名不能被当成番号', filename: '站点宣传ABC123.COM.jpg', expected: null },
    { scenario: '先清理域名再清理扩展名', filename: 'AS123.in', expected: null },
    { scenario: '域名后的下划线保留真实番号', filename: '@site99.tv_STARS-123.mp4', expected: 'STARS-123' },
    { scenario: '连字符连接的域名不吞掉番号', filename: 'CAWD-123-uncensored-site2p.com.mp4', expected: 'CAWD-123' },
    { scenario: '下划线连接的域名不吞掉番号', filename: 'REBDB-123_site99.com.mp4', expected: 'REBDB-123' },
    { scenario: '尾部宣传标识不改变已找到的番号', filename: 'SDMU123_CB-AV9.CC.jpg', expected: 'SDMU-123' },
    { scenario: '带数字的前置标签不抢占明确分隔的番号', filename: '【tag88668】【site8.cc】FOL-21 示例 Vol.21.avi', expected: 'FOL-21' },
    { scenario: '标题中的空格数字不抢占明确分隔的番号', filename: '示例 Girl 41 (LAFBD-41)[BD Remux].mkv', expected: 'LAFBD-41' },
    { scenario: '日期前缀不抢占字母番号', filename: 'site99.la@2025-09-16PRED-123中文标题10次.mp4', expected: 'PRED-123' },
    { scenario: '多个番号优先取第一个明确分隔的候选', filename: 'ABC-123中文XYZ-456.mp4', expected: 'ABC-123' },
    { scenario: 'HEYZO 规则优先于日期规则', filename: 'HEYZO1234 011015-780.mp4', expected: 'HEYZO-1234' },
    { scenario: 'MD 系列规则优先于日期规则', filename: 'MDX-0123 011015-780.mp4', expected: 'MDX-0123' },
    { scenario: '日期规则优先于 HEYDOUGA 规则', filename: 'heydouga4030-2131 011015-780.mp4', expected: '011015-780' },
    { scenario: '合并文件的标题序号不作为番号', filename: '(null)_(null)_Title_02_Merge(1).mp4', expected: null },
    { scenario: '保留录制名称中的数字不误取画质', filename: 'sample1-1080P.mp4', expected: null },
    { scenario: '宣传名称中的 vip 编号不作为番号', filename: '站点宣传....vip1234.mp4', expected: null },
  ])('$scenario', ({ filename, expected }) => {
    expect(getAvNumber(filename)).toBe(expected)
  })
})

describe('平台补零的适用范围', () => {
  it.each(['ABP', 'ATFB', 'IPTD', 'IPX', 'IPZ', 'IPZZ', 'JUL', 'MEYD', 'MXGS', 'SDMU', 'SIV'])('%s 的紧凑五位编号去除补零', (prefix) => {
    expect(getAvNumber(`${prefix.toLowerCase()}00123.mp4`)).toBe(`${prefix}-123`)
  })

  it.each([
    { scenario: '域名与尾缀组合', filename: 'site99.la@ipx00853hhb.mp4', expected: 'IPX-853' },
    { scenario: '转义域名与无扩展名组合', filename: String.raw`www\.site99.la@ipx00853hhb`, expected: 'IPX-853' },
    { scenario: '补零后至少保留三位', filename: 'ipx00001hhb.mp4', expected: 'IPX-001' },
    { scenario: '四位有效流水号保留四位', filename: 'mxgs01002.mp4', expected: 'MXGS-1002' },
    { scenario: '平台数字前缀不影响补零', filename: '118abp00123.mp4', expected: 'ABP-123' },
    { scenario: 'SIV 平台编号与数字分段组合', filename: '118siv00028-2', expected: 'SIV-028' },
    { scenario: 'SIV 平台编号与 hhb 尾缀组合', filename: '118siv00014hhb.wmv', expected: 'SIV-014' },
    { scenario: '紧凑五位 00 前缀带封面尾缀统一去补零', filename: 'abc00123B.jpg', expected: 'ABC-123' },
    { scenario: '紧凑五位 00 前缀带数字分段统一去补零', filename: 'abc00123_01.wmv', expected: 'ABC-123' },
    { scenario: '未知系列保留四位零', filename: 'ch0156_01.mp4', expected: 'CH-0156' },
    { scenario: '连字符分隔不归一化', filename: 'IPX-00853.mp4', expected: 'IPX-00853' },
    { scenario: '下划线分隔不归一化', filename: 'IPX_00853.mp4', expected: 'IPX-00853' },
    { scenario: '空格分隔不归一化', filename: 'IPX 00853.mp4', expected: 'IPX-00853' },
    { scenario: '已知系列的四位紧凑编号不归一化', filename: 'ipx0853hhb.mp4', expected: 'IPX-0853' },
    { scenario: '特殊系列的前导零不归一化', filename: 'FC2-PPV-0123456.mp4', expected: 'FC2-PPV-0123456' },
  ])('$scenario', ({ filename, expected }) => {
    expect(getAvNumber(filename)).toBe(expected)
  })
})

describe('字幕、分段与画质尾缀', () => {
  it.each([
    { scenario: '紧凑番号字幕尾缀', filename: 'ABC123C.torrent', expected: 'ABC-123' },
    { scenario: '封面组合尾缀', filename: 'ABC123CB.jpg', expected: 'ABC-123' },
    { scenario: '多重扩展名只清理最后一级', filename: 'ABC123C.a.jpg', expected: 'ABC-123' },
    { scenario: '字母分段', filename: 'ABC-123D.wmv', expected: 'ABC-123' },
    { scenario: 'r 尾缀', filename: 'ABC-123r.avi', expected: 'ABC-123' },
    { scenario: 'ch 字幕尾缀', filename: 'ABC-123ch.mp4', expected: 'ABC-123' },
    { scenario: 'chinan 字幕尾缀', filename: 'ABC-123chinan.mp4', expected: 'ABC-123' },
    { scenario: 'hhb 数字分段紧凑五位 00 前缀去补零', filename: 'pgd00123hhb2.wmv', expected: 'PGD-123' },
    { scenario: 'cd 数字分段', filename: '[site99.la]ABC-123cd2.mp4', expected: 'ABC-123' },
    { scenario: '日文封面尾缀', filename: 'atfb00123jp-1.jpg', expected: 'ATFB-123' },
    { scenario: '图片 pl 尾缀', filename: '1abc123pl[1].jpg', expected: 'ABC-123' },
    { scenario: '图片 pic 尾缀保留四位零', filename: 'abc0015pic.zip', expected: 'ABC-0015' },
    { scenario: '字幕 st 尾缀', filename: 'abc123st.vtt', expected: 'ABC-123' },
    { scenario: 'HD 尾缀与日期前缀', filename: '0322-abc123HD.wmv', expected: 'ABC-123' },
    { scenario: 'FHD 尾缀与紧凑日期前缀', filename: '0214abc123FHD.mp4', expected: 'ABC-123' },
    { scenario: 'FHDALL 尾缀与无扩展名', filename: '0529ipz577FHDALL', expected: 'IPZ-577' },
    { scenario: 'FHDALL 尾缀与补零组合', filename: '0529ipz00577FHDALL.mp4', expected: 'IPZ-577' },
    { scenario: '下划线分隔的英文标题', filename: 'ABC_123sample_1080p.mkv', expected: 'ABC-123' },
    { scenario: '弯引号分隔的英文标题', filename: 'ABC-123SAMPLE’S日文标题.wmv', expected: 'ABC-123' },
    { scenario: '不能截掉未知字母尾缀', filename: 'ABC-123XYZ.mp4', expected: null },
    { scenario: '画质尾缀后不能再拼字母', filename: 'IPZ-577FHDALLXYZ.mp4', expected: null },
    { scenario: '画质尾缀后不能再拼数字', filename: 'IPZ-577FHDALL1080.mp4', expected: null },
  ])('$scenario', ({ filename, expected }) => {
    expect(getAvNumber(filename)).toBe(expected)
  })
})

describe('特殊系列和数字边界', () => {
  it.each([
    { scenario: 'HEYZO 的 hd 标记', filename: 'heyzo_hd_0123_full.mp4', expected: 'HEYZO-0123' },
    { scenario: 'HEYZO 的 lt 标记', filename: 'heyzo_lt_0123_full.mp4', expected: 'HEYZO-0123' },
    { scenario: 'MD 开头的普通系列不被截短', filename: 'MDG-123.mp4', expected: 'MDG-123' },
    { scenario: '四字母 MD 系列不被截短', filename: 'MDNH-004.wmv', expected: 'MDNH-004' },
    { scenario: '连续 heydouga 前缀', filename: 'heydouga4030-2131.wmv', expected: '4030-2131' },
    { scenario: '复合 XXX-AV 前缀', filename: 'site99.la@XXX-AV-20845_sample2.mkv', expected: 'XXX-AV-20845' },
    { scenario: '字母数字混合前缀', filename: 'T28-123.mp4', expected: 'T28-123' },
    { scenario: '带三位数字前缀的显式分隔番号保留前缀', filename: '200GANA-1703.mp4', expected: '200GANA-1703' },
    { scenario: '下划线后平台数字前缀去补零', filename: 'h_295abc00123.mp4', expected: 'ABC-123' },
    { scenario: 'MMDDYY 日期番号与连字符', filename: 'site99.la@011015-780-carib-1080p.mp4', expected: '011015-780' },
    { scenario: 'MMDDYY 日期番号与两位序号', filename: '123114_01.mp4', expected: '123114_01' },
    { scenario: '中文标签中的日期番号', filename: '整理【011015-780中文标题-1】.srt', expected: '011015-780' },
    { scenario: '时间戳不能截取为日期番号', filename: '中文标题20170120195918.mp4', expected: null },
    { scenario: '长数字不能回溯为日期番号', filename: '测试记录0001010101.mp4', expected: null },
    { scenario: 'FC2 长流水号不能截短', filename: 'FC2-PPV-12345678.mp4', expected: null },
    { scenario: 'HEYZO 长流水号不能截短', filename: 'HEYZO-12345.mp4', expected: null },
  ])('$scenario', ({ filename, expected }) => {
    expect(getAvNumber(filename)).toBe(expected)
  })
})

describe('中文标题和站点宣传边界', () => {
  it.each([
    { scenario: '中文不能被删除后拼出字母和年份', filename: '台湾uu直播 20年服务全球.mp4', expected: null },
    { scenario: '日文不能被删除后拼出字母和年份', filename: 'uuライブ配信 20周年.mp4', expected: null },
    { scenario: '中文隔开的前缀与数字不拼接', filename: 'ABC中文123.mp4', expected: null },
    { scenario: '特殊番号也不跨中文拼接', filename: 'FC2中文PPV-123456.mp4', expected: null },
    { scenario: '中文紧邻真实番号允许识别', filename: '中文标题ABC-123宣传20年.mp4', expected: 'ABC-123' },
    { scenario: '站点宣传中的域名不作为番号', filename: '- ｜ 站点精品｜AS123.in｜', expected: null },
    { scenario: '繁体论坛尾标不作为番号', filename: '@｜169BBS｜SEX169 論壇｜', expected: null },
    { scenario: '简体论坛尾标不作为番号', filename: 'SITE123 论坛', expected: null },
    { scenario: '显式分隔的番号保留', filename: 'SEX-169.mp4', expected: 'SEX-169' },
    { scenario: '跳过论坛尾标继续寻找真实番号', filename: '｜SEX169 論壇｜abp00123.mp4', expected: 'ABP-123' },
    { scenario: '标题里的论坛字样不触发尾标过滤', filename: 'ABP123 论坛首发.mp4', expected: 'ABP-123' },
  ])('$scenario', ({ filename, expected }) => {
    expect(getAvNumber(filename)).toBe(expected)
  })
})

describe('欧美发行格式与番号的区分', () => {
  it.each([
    { scenario: '域名和媒体标签之后的已知来源', filename: 'site99.com@[中文字幕][4K]LegalPorno.25.01.15.Sample.GIO346.XXX.1080p.MP4-KTR', expected: null },
    { scenario: '无日期的 X-Art 来源', filename: 'x-art_solo_sample_1080', expected: null },
    { scenario: '带日期的 X-Art 来源', filename: 'x-art_25-01-15_sample_1080p', expected: null },
    { scenario: 'VR 来源的发行元数据', filename: 'DDFNetworkVR.25.01.15.Sample.XXX.VR180.2700p.MP4-VACCiNE[rarbg]', expected: null },
    { scenario: '编号式媒体标签不阻断来源识别', filename: '[MP4][H264]LegalPorno.25.01.15.Sample.GIO346.mp4', expected: null },
    { scenario: '无编号标签不阻断来源识别', filename: '[NoDRM][1080p]x-art_solo_sample_1080.mp4', expected: null },
    { scenario: '未知来源加发行词不拒绝真实番号', filename: 'Unknown.25.01.15.ABP-123.XXX.1080p.mp4', expected: 'ABP-123' },
    { scenario: '标题中提及来源不影响已有番号', filename: 'ABP-123_LegalPorno.25.01.15.reference.mp4', expected: 'ABP-123' },
    { scenario: '方括号里的番号不能当媒体标签清理', filename: '[ABP-123]x-art_reference.mp4', expected: 'ABP-123' },
    { scenario: '中文括号里的番号不能当媒体标签清理', filename: '【ABP-123】DDFNetworkVR.25.01.15.reference.mp4', expected: 'ABP-123' },
    { scenario: '特殊番号不能当媒体标签清理', filename: '[FC2-PPV-123456]x-art_reference.mp4', expected: 'FC2-PPV-123456' },
    { scenario: '片段代码不是目标番号', filename: '示例标题 SZ2446 fhd', expected: null },
    { scenario: '已确认的 SZDZ 文件前缀不是目标番号', filename: 'SZDZ5581.mp4', expected: null },
    { scenario: '跳过 SZDZ 文件前缀继续识别', filename: 'SZDZ5581 ipx00853hhb.mp4', expected: 'IPX-853' },
    { scenario: '相近前缀不按片段代码过滤', filename: 'SZD5581.mp4', expected: 'SZD-5581' },
    { scenario: '分隔形式的片段代码也过滤', filename: 'SZ-2446.mp4', expected: null },
    { scenario: '跳过片段代码继续识别', filename: 'SZ2446 ipx00853hhb.mp4', expected: 'IPX-853' },
    { scenario: '紧凑投影标记不是番号', filename: 'VR180.2700p.mp4', expected: null },
    { scenario: '另一种投影标记不是番号', filename: 'VR360.2160p.mp4', expected: null },
    { scenario: '跳过投影标记继续识别', filename: 'VR180 ipx00853hhb.mp4', expected: 'IPX-853' },
    { scenario: '显式分隔的 VR 番号保留', filename: 'VR-180.mp4', expected: 'VR-180' },
    { scenario: '流水号恰好为分辨率仍保留', filename: 'MXGS_1080.mp4', expected: 'MXGS-1080' },
    { scenario: '来源内部代码不在来源之外全局禁用', filename: 'GIO346.mp4', expected: 'GIO-346' },
  ])('$scenario', ({ filename, expected }) => {
    expect(getAvNumber(filename)).toBe(expected)
  })
})

describe('集数、发布信息与文件容量', () => {
  it.each([
    { scenario: '剧集范围不作为番号', filename: '示例.Sample.2022.EP01-08.HD1080P.X264.AAC.CHS.Group', expected: null },
    { scenario: '单集集数不作为番号', filename: 'Sample.2022.EP01.HD1080P.X264.AAC.CHS.Group.mp4', expected: null },
    { scenario: '跳过集数继续识别紧凑番号', filename: 'Sample.ep02.abp00123.mp4', expected: 'ABP-123' },
    { scenario: '跳过集数不拼接两侧的字母和数字', filename: 'ABC EP01 123.mp4', expected: null },
    { scenario: '显式分隔的 EP 番号保留', filename: 'EP-123.mp4', expected: 'EP-123' },
    { scenario: '音频编码后的发布组编号不作为番号', filename: 'Sample.2008.1080p.BluRay.x264.DTS-10012@Group.mkv', expected: null },
    { scenario: '跳过发布信息继续识别分隔番号', filename: 'DTS-10012@Group.ABC-123.mkv', expected: 'ABC-123' },
    { scenario: '没有发布组的 DTS 番号保留', filename: 'DTS-10012.mp4', expected: 'DTS-10012' },
    { scenario: 'MP4 紧邻小数容量不截出编号', filename: '[site99.com]示例[MP41.14G]', expected: null },
    { scenario: '末尾的小数容量在扩展名之前处理', filename: '示例 MP41.14G', expected: null },
    { scenario: 'MP4 和容量不作为混合前缀番号', filename: '[site99.com]示例[MP4-417M]', expected: null },
    { scenario: '跳过容量继续识别紧凑番号', filename: '[mp41.25GB]abc123.mp4', expected: 'ABC-123' },
    { scenario: '容量不抢占前面的普通番号', filename: 'ABC-123[MP4-417M].mp4', expected: 'ABC-123' },
    { scenario: '没有容量单位的混合前缀番号保留', filename: 'MP4-417.mp4', expected: 'MP4-417' },
  ])('$scenario', ({ filename, expected }) => {
    expect(getAvNumber(filename)).toBe(expected)
  })
})

describe('括号中的账号与番号', () => {
  it.each([
    { scenario: '全角括号中的账号不作为番号', filename: '（@xyz12345）示例(2).mp4', expected: null },
    { scenario: '跳过半角括号中的账号继续识别紧凑番号', filename: '(@xyz12345)ipx00123.mp4', expected: 'IPX-123' },
    { scenario: '没有括号的紧凑番号保留', filename: '@xyz12345.mp4', expected: 'XYZ-12345' },
    { scenario: '括号中带分隔符的番号保留', filename: '（@ABC-123）.mp4', expected: 'ABC-123' },
    { scenario: '已知系列的紧凑番号保留', filename: '（@ipx00123）.mp4', expected: 'IPX-123' },
    { scenario: '特殊系列的紧凑番号保留', filename: '(@fc2123456).mp4', expected: 'FC2-PPV-123456' },
  ])('$scenario', ({ filename, expected }) => {
    expect(getAvNumber(filename)).toBe(expected)
  })
})

describe('画质标签与分辨率', () => {
  it.each([
    { scenario: '画质后的宽高和帧率不作为番号', filename: 'sample-hd_1920_1080_30fps.mp4', expected: null },
    { scenario: '大写画质标签与连字符宽高', filename: 'sample-FHD-1920-1080.mp4', expected: null },
    { scenario: '紧凑画质标签与宽高', filename: 'sample-uhd3840_2160.mp4', expected: null },
    { scenario: '空格分隔的画质标签与宽高', filename: 'sample HD 1920 1080.mp4', expected: null },
    { scenario: '跳过媒体参数继续寻找真实番号', filename: 'hd_1920_1080_30fps_ABP-123.mp4', expected: 'ABP-123' },
    { scenario: '未知系列后的数字不按宽高过滤', filename: 'ABCDE_1920_1080.mp4', expected: 'ABCDE-1920' },
    { scenario: '没有后续高度的候选保持既有识别', filename: 'HD-1920.mp4', expected: 'HD-1920' },
    { scenario: '高度后的字母不是尺寸参数', filename: 'HD_1920_1080title.mp4', expected: 'HD-1920' },
  ])('$scenario', ({ filename, expected }) => {
    expect(getAvNumber(filename)).toBe(expected)
  })
})

describe('相机和录制名称', () => {
  it.each(['IMG_', 'DSC_', 'DSCN', 'DSCF', 'MVI_'])('%s 相机编号不作为番号', (prefix) => {
    expect(getAvNumber(`site99.la@${prefix}4847.JPG`)).toBeNull()
  })

  it.each([
    { scenario: '小写相机编号与前导零', filename: 'img_0001.MOV', expected: null },
    { scenario: '相机前缀使用连字符仍作为番号', filename: 'IMG-4847.mp4', expected: 'IMG-4847' },
    { scenario: '相机名称不能在前缀内部匹配', filename: 'XIMG_4847.mp4', expected: 'XIMG-4847' },
    { scenario: '普通下划线番号保留', filename: 'PGD_661@sample.ISO', expected: 'PGD-661' },
    { scenario: '跳过相机编号继续识别紧凑番号', filename: 'DSCN4847_abp00123.mp4', expected: 'ABP-123' },
    { scenario: '域名之后的名称加录制时间过滤', filename: String.raw`www\.site99.la@Model-999_20260110_013903`, expected: null },
    { scenario: '无域名的名称加录制时间过滤', filename: 'Model-123_20260110_013903.mp4', expected: null },
    { scenario: '已知系列加录制时间仍保留', filename: 'ABP-123_20260110_013903.mp4', expected: 'ABP-123' },
    { scenario: '已知补零系列加录制时间仍保留', filename: 'ipx00853hhb_20260110_013903.mp4', expected: 'IPX-853' },
    { scenario: '特殊番号加录制时间仍保留', filename: 'FC2-PPV-123456_20260110_013903.mp4', expected: 'FC2-PPV-123456' },
    { scenario: '没有录制时间的未知系列仍保留', filename: 'ABCDE-123.mp4', expected: 'ABCDE-123' },
    { scenario: '无效日期时间不触发录制过滤', filename: 'ABCDE-123_20261399_999999.mp4', expected: 'ABCDE-123' },
  ])('$scenario', ({ filename, expected }) => {
    expect(getAvNumber(filename)).toBe(expected)
  })
})

describe('时间戳、增强模型、系统命名与漏提补全', () => {
  it.each([
    { scenario: '带日期前缀的毫秒时间戳不作为日期番号', filename: 'VID_20240310_030853_807.mp4', expected: null },
    { scenario: '连字符日期与毫秒时间戳不作为日期番号', filename: 'Sample_20230508-011137-572.mp4', expected: null },
    { scenario: '无分隔长数字时间戳不作为日期番号', filename: 'Chat_20180927_120513440.jpg', expected: null },
    { scenario: 'Topaz 紧凑模型后缀不作为番号', filename: 'VID_20230904_220728_114_ev_amq13.mp4', expected: null },
    { scenario: 'Topaz 连字符模型后缀不作为番号', filename: 'Sample_2.00x_1920x1080_amq-12.mp4', expected: null },
    { scenario: 'Topaz 模型后缀不影响真实番号', filename: 'ABP-123_amq13.mp4', expected: 'ABP-123' },
    { scenario: 'HDR10 编码标记不作为番号', filename: 'Sample.2023.2160p.Blu-ray.HDR10.H.265.mkv', expected: null },
    { scenario: '切分时间戳不作为番号', filename: '20220126_Split00-00-05_00-11-00.mp4', expected: null },
    { scenario: '紧凑两位动画标记不作为番号', filename: '[Group] Sample Anime CM01 (BDrip 1920x1080).mkv', expected: null },
    { scenario: '通用日期发行场景跳过内部紧凑代码', filename: 'StudioX.23.08.04.Sample.NRX146.4k.mp4', expected: null },
    { scenario: '无分隔日期发行场景跳过内部紧凑代码', filename: 'StudioY_20230328_EKS142_Sample.mp4', expected: null },
    { scenario: '日期尾缀不作为番号', filename: 'sample-pjg-20-09-25-demo-2160p.mp4', expected: null },
    { scenario: '语义版本号不作为番号', filename: 'Sample_APP_10.7.1_pkg.dmg', expected: null },
    { scenario: '雪花 ID 与时间戳命名不作为番号', filename: 'user1997-1074951275983171584-20181218_165530-vid1.mp4', expected: null },
    { scenario: '社媒时间范围归档目录不作为番号', filename: 'user1997-likes-20190111_132157-20200306_180015-media', expected: null },
    { scenario: '标准 UUID 不作为番号', filename: 'ABCD1234-EE13-4840-A307-DD4D2EE25EAE.mp4', expected: null },
    { scenario: '纯英文长标题跳过未知紧凑场景码', filename: 'Studio - 2016 Double Scene With Sample Star SPE138 s03 1080p.mp4', expected: null },
    { scenario: '纯英文长标题保留显式连字符番号', filename: 'Studio Sample Title With English Words ABP-123 1080p.mp4', expected: 'ABP-123' },
    { scenario: '相册随机四大写字母加四位数字不作为番号', filename: 'WLLK4056.MP4', expected: null },
    { scenario: '混合大小写未知前缀不作为番号', filename: '【Luna520】示例标题.mp4', expected: null },
    { scenario: '连字符链中间两位数段不作为番号', filename: '9FXX-SM-05 示例', expected: null },
    { scenario: '紧跟月日日期的两位数不作为番号', filename: 'Studio-hd_19-0206sample4k.mp4', expected: null },
    { scenario: '紧凑年份紧跟月日不作为番号', filename: '示例baby2021，12.11.mp4', expected: null },
    { scenario: '长十六进制串不截出番号', filename: 'Sample (645503dc98847).mp4', expected: null },
    { scenario: 'Sony 无下划线相机编号不作为番号', filename: 'DSC07067.jpg', expected: null },
    { scenario: 'Canon RAW 相机编号不作为番号', filename: '_MG_8579.cr2', expected: null },
    { scenario: '系统通用媒体词不作为番号', filename: 'video_2024-01-13_03-15-08.mp4', expected: null },
    { scenario: '通用照片词与日期不作为番号', filename: 'photo_99_2026-09-08_02-29-08.jpg', expected: null },
    { scenario: '通用图片词不作为番号', filename: 'image052.jpg', expected: null },
    { scenario: '相机视频序号不作为番号', filename: 'mov_0002.mkv', expected: null },
    { scenario: 'VR 左右眼 180 标记不作为番号', filename: 'sample_30586_lr_180.mp4', expected: null },
    { scenario: '未知系列空格词组不作为番号', filename: '[Studio] 2021-01-01 Sample - Hello 2021.zip', expected: null },
    { scenario: '紧跟域名的发布者前缀不作为番号', filename: 'user100@www.site99.net@示例标题.mp4', expected: null },
    { scenario: '无顶级域采集站标记不作为番号', filename: 'gc2048 (9).mp4', expected: null },
    { scenario: '紧凑随机串不套用下划线标题尾缀', filename: 'sample_abc1234q_randomtoken.mp4', expected: null },
    { scenario: '剧集集数不触发混合前缀规则', filename: 'Show - S01E31 - 520.mkv', expected: null },
    { scenario: '图集后缀不触发混合前缀规则', filename: 'tumblr_abc1v2gh6go1_640.jpg', expected: null },
    { scenario: '图集季号不触发混合前缀规则', filename: 'sample_name_s2-003.jpg', expected: null },
    { scenario: '裸东京热编号正确提取', filename: 'site99.la@n0762.mkv', expected: 'N0762' },
    { scenario: '带增强后缀的裸东京热编号正确提取', filename: '【n0425_sample_iris2】.mp4', expected: 'N0425' },
    { scenario: 'FC 简写七位编号正确提取', filename: 'site99.la@fc4437929.mp4', expected: 'FC2-PPV-4437929' },
    { scenario: '无连字符 XXXAV 归一化为 XXX-AV', filename: 'xxxav-24467.mp4', expected: 'XXX-AV-24467' },
    { scenario: '无码蓝光字母序号正确提取', filename: 'site99.la@MKBD-S94.mp4', expected: 'MKBD-S94' },
    { scenario: '字母数字字母混合前缀正确提取', filename: 'S2M-050-MW.mp4', expected: 'S2M-050' },
    { scenario: '无码蓝光混合前缀正确提取', filename: 'site99.la@S2MBD-016.mp4', expected: 'S2MBD-016' },
    { scenario: '复杂蓝光系列正确提取', filename: 'site99.la@SM3D2DBD-17.mkv', expected: 'SM3D2DBD-17' },
    { scenario: '六字母显式连字符前缀正确提取', filename: 'site99.la@MGSMPL-001.mp4', expected: 'MGSMPL-001' },
    { scenario: '长前缀显式连字符无码系列正确提取', filename: 'site99.la@fellatiojapan-303.mp4', expected: 'FELLATIOJAPAN-303' },
    { scenario: '麻豆节目系列紧凑两位正确提取', filename: 'MTVQ01 EP9 示例.ts', expected: 'MTVQ-01' },
    { scenario: '无码紧凑长前缀系列正确提取', filename: 'gachig134_hd.wmv', expected: 'GACHIG-134' },
    { scenario: '无码空格长前缀系列正确提取', filename: 'Jukujo 2605 示例.wmv', expected: 'JUKUJO-2605' },
    { scenario: 'FC2 跨词括号编号正确提取', filename: 'Sample Name FC2 Uncensored Leaked (2701833).mp4', expected: 'FC2-PPV-2701833' },
    { scenario: '紧凑容器尾缀 MP4 正确提取', filename: 'ABC123MP4', expected: 'ABC-123' },
    { scenario: '六字母下划线普通词不作为番号', filename: 'test_upload_115.txt', expected: null },
  ])('$scenario', ({ filename, expected }) => {
    expect(getAvNumber(filename)).toBe(expected)
  })
})

describe('已知系列的发行标题', () => {
  it.each([
    ['ABP - 123 Sample.mp4', 'ABP-123'],
    ['【ipx - 012】示例.mkv', 'IPX-012'],
    ['ABP-123s.avi', 'ABP-123'],
    ['SNIS-123Title Sample.mkv', 'SNIS-123'],
    ['ABP-123Title.mkv', 'ABP-123'],
    ['ABC - 123 Sample.mp4', null],
    ['FC - 123.mkv', null],
    ['[HD] SDMU - 123 Sample.mkv', 'SDMU-123'],
    ['ABC-123s.avi', null],
    ['ABC-123Title.mkv', null],
    ['ABP-123XYZ.mkv', null],
    ['ABP-123Title2.mp4', null],
    ['ABP-123suffix.mp4', null],
    ['ABP - 123456.mp4', null],
    ['ABP - 123XYZ.mkv', null],
    ['ABP - 123 FC2-PPV-123456.mp4', 'FC2-PPV-123456'],
  ])('%s', (filename, expected) => {
    expect(getAvNumber(filename)).toBe(expected)
  })
})

describe('发布组、画质、校验码、动画和音乐标签', () => {
  it.each([
    'Show.S02.WEBRip.x265-ION265.mkv',
    'Sample hd-720.mp4',
    'Sample.1080p.BluRay.x264-HD1080.mkv',
    'Sample_HD_1080p_English.mkv',
    'Sample - 03 [123FC456].mkv',
    'Sample [ABCD0123].mkv',
    'Sample_4th_16_[1920x1080].mkv',
    'Sample-21st-2011-Demo',
    'Sample 2nd-25',
    'Sample_3rd_17',
    'Sample_the_13th_2009_Group.avi',
    '【附NCOP_ED_01】',
    'ed_02.jpg',
    'Sample [MP3-320].mkv',
    'MP3-daily-2023-June-11-Sample',
    'FLAC-daily-2022-July-03-Demo',
    'MP3-daily-2023-JUL-12-Demo',
    'Sample-MP3-320_',
  ])('排除 %s', (filename) => {
    expect(getAvNumber(filename)).toBeNull()
  })

  it.each([
    ['Show.x265-ION265.abp00123.mkv', 'ABP-123'],
    ['[HD-720]abp00123.mkv', 'ABP-123'],
    ['[123FC456] abp00123.mkv', 'ABP-123'],
    ['Sample_4th_16_ABP-123.mkv', 'ABP-123'],
    ['ED_01_abp00123.mp4', 'ABP-123'],
    ['[MP3-320] ABP-123.mp4', 'ABP-123'],
    ['MP3-daily-2023-June-11-ABP-123', 'ABP-123'],
    ['MP3-daily-2023-ABP-12-Sample.mp4', 'ABP-12'],
    ['ION-265.mp4', 'ION-265'],
    ['HD-123.mp4', 'HD-123'],
    ['[ABC-00123].mkv', 'ABC-00123'],
    ['[ABC00123].mkv', 'ABC-123'],
    ['[ABC00123]示例.mkv', 'ABC-123'],
    ['[FC123456].mkv', 'FC2-PPV-123456'],
    ['TH-16.mkv', 'TH-16'],
    ['ED-01.mkv', 'ED-01'],
    ['MP3-123.mkv', 'MP3-123'],
    ['DAILY-123.mkv', 'DAILY-123'],
  ])('保留 %s 中的真实编号', (filename, expected) => {
    expect(getAvNumber(filename)).toBe(expected)
  })
})

describe('带数字前缀番号与等价比较', () => {
  it.each([
    ['200GANA-1986.mp4', '200GANA-1986'],
    ['jpsao.com-261ARA-340.mp4', '261ARA-340'],
    ['332NAMA-034.mp4', '332NAMA-034'],
    ['259LUXU-1017.mp4', '259LUXU-1017'],
    ['259LUXU-990.mp4', '259LUXU-990'],
    ['261ARA-331.mp4', '261ARA-331'],
    ['[site99.la] 123ABC-123.mkv', '123ABC-123'],
  ])('显式分隔格式保留三位数字前缀：%s', (filename, expected) => {
    expect(getAvNumber(filename)).toBe(expected)
  })

  it('仅紧凑格式仍按平台数字前缀处理', () => {
    expect(getAvNumber('118abp00123.mp4')).toBe('ABP-123')
    expect(getAvNumber('200GANA1986.mp4')).toBe('GANA-1986')
  })

  it.each([
    ['200GANA-1986', 'GANA-1986', true],
    ['GANA-1986', '200GANA-1986', true],
    ['200GANA_1986', 'GANA 1986', true],
    ['261ARA-340', 'ARA-340', true],
    ['200GANA-1986', '261GANA-1986', false],
    ['100ABC-123', '200ABC-123', false],
    ['100ABC-123', 'ABC-123', true],
    ['100ABC123', 'ABC123', true],
    ['200GANA-1986', '2024GANA-1986', false],
    ['2024GANA-1986', 'GANA-1986', false],
    ['123ABCDEF', 'ABCDEF', false],
    ['ABC-123', 'ABC-124', false],
    ['', 'ABC-123', false],
  ])('番号等价比较：%s ↔ %s = %s', (left, right, expected) => {
    expect(areMovieCodesEquivalent(left, right)).toBe(expected)
  })
})
