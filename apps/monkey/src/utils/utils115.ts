import type { Api } from '@115master/drive115'
import type { IconValue } from '@/icons'
import { GM_xmlhttpRequest } from '$'
import { Share } from '@115master/drive115'

import { I } from '@/icons'

export type IconUrl = `https://${string}`
export type FileIcon = IconValue | IconUrl

export class Utils115 {
  static getFileExtensionIcon(ico: string): IconUrl {
    const ASSETS_URL = 'https://cdnres.115.com/site/static/style_v10.0/file/images/file_type'

    const map: Record<string, IconUrl> = {
      // document
      'docx': `${ASSETS_URL}/document/docx.svg?_vh=eb2e04a_88`,
      'xlsx': `${ASSETS_URL}/document/xlsx.svg?_vh=eb2e04a_88`,
      'pptx': `${ASSETS_URL}/document/pptx.svg?_vh=eb2e04a_88`,
      'txt': `${ASSETS_URL}/document/txt.svg?_vh=eb2e04a_88`,
      'pdf': `${ASSETS_URL}/document/pdf.svg?_vh=eb2e04a_88`,
      'srt': `${ASSETS_URL}/document/srt.svg?_vh=eb2e04a_88`,
      'ass': `${ASSETS_URL}/document/ass.svg?_vh=eb2e04a_88`,
      'sub': `${ASSETS_URL}/document/sub.svg?_vh=eb2e04a_88`,
      'torrent': `${ASSETS_URL}/document/torrent.svg?_vh=14ad5e4_92`,
      'cad': `${ASSETS_URL}/document/cad.svg?_vh=77f7c03_92`,
      'cdr': `${ASSETS_URL}/document/cdr.svg?_vh=d9b3922_92`,
      'chm': `${ASSETS_URL}/document/chm.svg?_vh=980434e_92`,
      'crx': `${ASSETS_URL}/document/crx.svg?_vh=d2a56d9_92`,
      'doc': `${ASSETS_URL}/document/doc.svg?_vh=29399a0_92`,
      'docm': `${ASSETS_URL}/document/doc.svg?_vh=29399a0_92`,
      'dot': `${ASSETS_URL}/document/doc.svg?_vh=29399a0_92`,
      'dotx': `${ASSETS_URL}/document/doc.svg?_vh=29399a0_92`,
      'dotm': `${ASSETS_URL}/document/doc.svg?_vh=29399a0_92`,
      'dps': `${ASSETS_URL}/document/dps.svg?_vh=2a5827d_92`,
      'dwg': `${ASSETS_URL}/document/dwg.svg?_vh=68108d4_92`,
      'et': `${ASSETS_URL}/document/et.svg?_vh=13febb8_92`,
      'fat': `${ASSETS_URL}/document/fat.svg?_vh=131e2ee_92`,
      'idx': `${ASSETS_URL}/document/idx.svg?_vh=15fbac9_92`,
      'ini': `${ASSETS_URL}/document/ini.svg?_vh=c7c4575_92`,
      'irc': `${ASSETS_URL}/document/irc.svg?_vh=bcdb974_92`,
      'jar': `${ASSETS_URL}/document/jar.svg?_vh=a3d27eb_92`,
      'json': `${ASSETS_URL}/document/json.svg?_vh=136ed20_92`,
      'key': `${ASSETS_URL}/document/key.svg?_vh=a0ad4db_92`,
      'log': `${ASSETS_URL}/document/log.svg?_vh=01f7ab8_92`,
      'lrc': `${ASSETS_URL}/document/lrc.svg?_vh=52cef12_92`,
      'mdb': `${ASSETS_URL}/document/mdb.svg?_vh=bf3d70d_92`,
      'mdf': `${ASSETS_URL}/document/mdf.svg?_vh=12f6003_92`,
      'mpp': `${ASSETS_URL}/document/mpp.svg?_vh=6639c5e_92`,
      'numbers': `${ASSETS_URL}/document/numbers.svg?_vh=e613418_92`,
      'odp': `${ASSETS_URL}/document/odp.svg?_vh=8688135_92`,
      'ods': `${ASSETS_URL}/document/ods.svg?_vh=7c33a17_92`,
      'odt': `${ASSETS_URL}/document/odt.svg?_vh=b819b00_92`,
      'oplx': `${ASSETS_URL}/document/oplx.svg?_vh=711edd9_92`,
      'pages': `${ASSETS_URL}/document/pages.svg?_vh=5e67f9c_92`,
      'ppt': `${ASSETS_URL}/document/ppt.svg?_vh=bd5654c_92`,
      'pptm': `${ASSETS_URL}/document/ppt.svg?_vh=bd5654c_92`,
      'pot': `${ASSETS_URL}/document/ppt.svg?_vh=bd5654c_92`,
      'pps': `${ASSETS_URL}/document/ppt.svg?_vh=bd5654c_92`,
      'ppsx': `${ASSETS_URL}/document/ppt.svg?_vh=bd5654c_92`,
      'reg': `${ASSETS_URL}/document/reg.svg?_vh=5cded76_92`,
      'rp': `${ASSETS_URL}/document/rp.svg?_vh=67ab7b0_92`,
      'rtf': `${ASSETS_URL}/document/rtf.svg?_vh=3ea956e_92`,
      'sketch': `${ASSETS_URL}/document/sketch.svg?_vh=841e1e9_92`,
      'ssa': `${ASSETS_URL}/document/ssa.svg?_vh=44e98ab_92`,
      'umd': `${ASSETS_URL}/document/umd.svg?_vh=84ac801_92`,
      'vsd': `${ASSETS_URL}/document/vsd.svg?_vh=bb916f6_92`,
      'wps': `${ASSETS_URL}/document/wps.svg?_vh=63e2a0b_92`,
      'wri': `${ASSETS_URL}/document/wri.svg?_vh=d03718e_92`,
      'xls': `${ASSETS_URL}/document/xls.svg?_vh=d5d5c5b_92`,
      'xlsm': `${ASSETS_URL}/document/xls.svg?_vh=d5d5c5b_92`,
      'xlsb': `${ASSETS_URL}/document/xls.svg?_vh=d5d5c5b_92`,
      'xlam': `${ASSETS_URL}/document/xls.svg?_vh=d5d5c5b_92`,
      'xltm': `${ASSETS_URL}/document/xls.svg?_vh=d5d5c5b_92`,
      'xltx': `${ASSETS_URL}/document/xls.svg?_vh=d5d5c5b_92`,
      'xmind': `${ASSETS_URL}/document/xmind.svg?_vh=325aaa6_92`,
      // application
      'exe': `${ASSETS_URL}/application/exe.svg?_vh=18f0547_88`,
      'apk': `${ASSETS_URL}/application/apk.svg?_vh=18f0547_88`,
      'ipa': `${ASSETS_URL}/application/ipa.svg?_vh=18f0547_88`,
      'deb': `${ASSETS_URL}/application/deb.svg?_vh=18f0547_88`,
      'bat': `${ASSETS_URL}/application/bat.svg?_vh=0eb974c_92`,
      'msi': `${ASSETS_URL}/application/msi.svg?_vh=4055954_92`,
      'pxl': `${ASSETS_URL}/application/pxl.svg?_vh=f1c390e_92`,
      'sis': `${ASSETS_URL}/application/sis.svg?_vh=735d76d_92`,
      // archive
      'zip': `${ASSETS_URL}/archive/zip.svg?_vh=4475ab7_88`,
      'rar': `${ASSETS_URL}/archive/rar.svg?_vh=4475ab7_88`,
      '7z': `${ASSETS_URL}/archive/7z.svg?_vh=4475ab7_88`,
      'tar': `${ASSETS_URL}/archive/tar.svg?_vh=4475ab7_88`,
      'dmg': `${ASSETS_URL}/archive/dmg.svg?_vh=b03b5c2_92`,
      'iso': `${ASSETS_URL}/archive/iso.svg?_vh=93d95b4_92`,
      'pkg': `${ASSETS_URL}/archive/pkg.svg?_vh=9c8d041_92`,
      'arj': `${ASSETS_URL}/archive/rar.svg?_vh=4475ab7_92`,
      'bzi': `${ASSETS_URL}/archive/rar.svg?_vh=4475ab7_92`,
      'cab': `${ASSETS_URL}/archive/rar.svg?_vh=4475ab7_92`,
      'cpi': `${ASSETS_URL}/archive/rar.svg?_vh=4475ab7_92`,
      'cra': `${ASSETS_URL}/archive/rar.svg?_vh=4475ab7_92`,
      'gzi': `${ASSETS_URL}/archive/rar.svg?_vh=4475ab7_92`,
      'hfs': `${ASSETS_URL}/archive/rar.svg?_vh=4475ab7_92`,
      'lzm': `${ASSETS_URL}/archive/rar.svg?_vh=4475ab7_92`,
      'lzh': `${ASSETS_URL}/archive/rar.svg?_vh=4475ab7_92`,
      'mbr': `${ASSETS_URL}/archive/rar.svg?_vh=4475ab7_92`,
      'rpm': `${ASSETS_URL}/archive/rar.svg?_vh=4475ab7_92`,
      'squ': `${ASSETS_URL}/archive/rar.svg?_vh=4475ab7_92`,
      'udf': `${ASSETS_URL}/archive/rar.svg?_vh=4475ab7_92`,
      'vhd': `${ASSETS_URL}/archive/rar.svg?_vh=4475ab7_92`,
      'wim': `${ASSETS_URL}/archive/rar.svg?_vh=4475ab7_92`,
      'xar': `${ASSETS_URL}/archive/rar.svg?_vh=4475ab7_92`,
      'xz': `${ASSETS_URL}/archive/rar.svg?_vh=4475ab7_92`,
      'z': `${ASSETS_URL}/archive/rar.svg?_vh=4475ab7_92`,
      // code
      'html': `${ASSETS_URL}/code/html.svg?_vh=18f0547_88`,
      'css': `${ASSETS_URL}/code/css.svg?_vh=18f0547_88`,
      'c': `${ASSETS_URL}/code/code.svg?_vh=82e9e61_92`,
      'cpp': `${ASSETS_URL}/code/code.svg?_vh=82e9e61_92`,
      'asp': `${ASSETS_URL}/code/code.svg?_vh=82e9e61_92`,
      'js': `${ASSETS_URL}/code/code.svg?_vh=82e9e61_92`,
      'php': `${ASSETS_URL}/code/code.svg?_vh=82e9e61_92`,
      'tpl': `${ASSETS_URL}/code/code.svg?_vh=82e9e61_92`,
      'xml': `${ASSETS_URL}/code/code.svg?_vh=82e9e61_92`,
      'h': `${ASSETS_URL}/code/code.svg?_vh=82e9e61_92`,
      'cs': `${ASSETS_URL}/code/code.svg?_vh=82e9e61_92`,
      'plist': `${ASSETS_URL}/code/code.svg?_vh=82e9e61_92`,
      'py': `${ASSETS_URL}/code/code.svg?_vh=82e9e61_92`,
      'rb': `${ASSETS_URL}/code/code.svg?_vh=82e9e61_92`,
      'sass': `${ASSETS_URL}/code/css.svg?_vh=e74d4aa_92`,
      'scss': `${ASSETS_URL}/code/css.svg?_vh=e74d4aa_92`,
      'less': `${ASSETS_URL}/code/css.svg?_vh=e74d4aa_92`,
      'htm': `${ASSETS_URL}/code/html.svg?_vh=1e9550e_92`,
      'ntfs': `${ASSETS_URL}/code/ntfs.svg?_vh=af99782_92`,
      // audio
      'aac': `${ASSETS_URL}/audio/aac.svg?_vh=f8f34a4_92`,
      'acc': `${ASSETS_URL}/audio/acc.svg?_vh=89211dd_92`,
      'aif': `${ASSETS_URL}/audio/aif.svg?_vh=3b644a5_92`,
      'aifc': `${ASSETS_URL}/audio/aifc.svg?_vh=9ed8036_92`,
      'aiff': `${ASSETS_URL}/audio/aiff.svg?_vh=8925d74_92`,
      'amr': `${ASSETS_URL}/audio/amr.svg?_vh=9520594_92`,
      'ape': `${ASSETS_URL}/audio/ape.svg?_vh=1162987_92`,
      'au': `${ASSETS_URL}/audio/au.svg?_vh=9712186_92`,
      'awb': `${ASSETS_URL}/audio/awb.svg?_vh=99fbf98_92`,
      'caf': `${ASSETS_URL}/audio/caf.svg?_vh=48a8d73_92`,
      'cda': `${ASSETS_URL}/audio/cda.svg?_vh=e65d20d_92`,
      'cue': `${ASSETS_URL}/audio/cue.svg?_vh=e9a4e38_92`,
      'dts': `${ASSETS_URL}/audio/dts.svg?_vh=2c56e41_92`,
      'far': `${ASSETS_URL}/audio/far.svg?_vh=6ac4e4b_92`,
      'flac': `${ASSETS_URL}/audio/flac.svg?_vh=e823f75_92`,
      'it': `${ASSETS_URL}/audio/it.svg?_vh=d2e0521_92`,
      'm3u': `${ASSETS_URL}/audio/m3u.svg?_vh=c3e7b4b_92`,
      'm4a': `${ASSETS_URL}/audio/m4a.svg?_vh=bfe08c0_92`,
      'mac': `${ASSETS_URL}/audio/mac.svg?_vh=d07db2a_92`,
      'mid': `${ASSETS_URL}/audio/mid.svg?_vh=89419e9_92`,
      'midi': `${ASSETS_URL}/audio/midi.svg?_vh=ebc4aec_92`,
      'mp1': `${ASSETS_URL}/audio/mp1.svg?_vh=46848ad_92`,
      'mp2': `${ASSETS_URL}/audio/mp2.svg?_vh=9b16160_92`,
      'mp3': `${ASSETS_URL}/audio/mp3.svg?_vh=3723971_92`,
      'mpa': `${ASSETS_URL}/audio/mpa.svg?_vh=33e98fd_92`,
      'mpc': `${ASSETS_URL}/audio/mpc.svg?_vh=28b593b_92`,
      'ogg': `${ASSETS_URL}/audio/ogg.svg?_vh=98ecb75_92`,
      'ra': `${ASSETS_URL}/audio/ra.svg?_vh=84e9b24_92`,
      'rmi': `${ASSETS_URL}/audio/rmi.svg?_vh=e333908_92`,
      's3m': `${ASSETS_URL}/audio/s3m.svg?_vh=62d7142_92`,
      'snd': `${ASSETS_URL}/audio/snd.svg?_vh=6f58bdd_92`,
      'stm': `${ASSETS_URL}/audio/stm.svg?_vh=1736930_92`,
      'tak': `${ASSETS_URL}/audio/tak.svg?_vh=d141f77_92`,
      'tta': `${ASSETS_URL}/audio/tta.svg?_vh=12d80eb_92`,
      'ttbl': `${ASSETS_URL}/audio/ttbl.svg?_vh=c8b0b7f_92`,
      'ttpl': `${ASSETS_URL}/audio/ttpl.svg?_vh=6e1eb0a_92`,
      'voc': `${ASSETS_URL}/audio/voc.svg?_vh=ef30122_92`,
      'vqf': `${ASSETS_URL}/audio/vqf.svg?_vh=5f7badd_92`,
      'wav': `${ASSETS_URL}/audio/wav.svg?_vh=34debe5_92`,
      'wma': `${ASSETS_URL}/audio/wma.svg?_vh=3ed9d4f_92`,
      'wmx': `${ASSETS_URL}/audio/wmx.svg?_vh=cd79265_92`,
      'wvx': `${ASSETS_URL}/audio/wvx.svg?_vh=42ff503_92`,
      'xm': `${ASSETS_URL}/audio/xm.svg?_vh=f010ee5_92`,
      // source
      'aep': `${ASSETS_URL}/source/aep.svg?_vh=0bd673d_92`,
      'ai': `${ASSETS_URL}/source/ai.svg?_vh=7d550ea_92`,
      'fla': `${ASSETS_URL}/source/fla.svg?_vh=9011d9f_92`,
      'psb': `${ASSETS_URL}/source/psb.svg?_vh=42feb30_92`,
      'psd': `${ASSETS_URL}/source/psd.svg?_vh=ff37639_92`,
      'xd': `${ASSETS_URL}/source/xd.svg?_vh=f445226_92`,
      // image
      'dng': `${ASSETS_URL}/image/dng.svg?_vh=b860474_92`,
      'hif': `${ASSETS_URL}/image/heif.svg?_vh=1c94668_92`,
      'img': `${ASSETS_URL}/image/img.svg?_vh=1cfa9ce_92`,
      'exif': `${ASSETS_URL}/image/img.svg?_vh=1cfa9ce_92`,
      'dds': `${ASSETS_URL}/image/other_pic.svg?_vh=09a33a4_92`,
      'dxf': `${ASSETS_URL}/image/other_pic.svg?_vh=09a33a4_92`,
      'emf': `${ASSETS_URL}/image/other_pic.svg?_vh=09a33a4_92`,
      'ppm': `${ASSETS_URL}/image/other_pic.svg?_vh=09a33a4_92`,
      'tga': `${ASSETS_URL}/image/other_pic.svg?_vh=09a33a4_92`,
      'pic': `${ASSETS_URL}/image/pic.svg?_vh=93b73eb_92`,
      'raw': `${ASSETS_URL}/image/raw.svg?_vh=c6af0a3_92`,
      'arw': `${ASSETS_URL}/image/raw.svg?_vh=c6af0a3_92`,
      'nef': `${ASSETS_URL}/image/raw.svg?_vh=c6af0a3_92`,
      'nrw': `${ASSETS_URL}/image/raw.svg?_vh=c6af0a3_92`,
      'cr2': `${ASSETS_URL}/image/raw.svg?_vh=c6af0a3_92`,
      'raf': `${ASSETS_URL}/image/raw.svg?_vh=c6af0a3_92`,
      'rw2': `${ASSETS_URL}/image/raw.svg?_vh=c6af0a3_92`,
      'pef': `${ASSETS_URL}/image/raw.svg?_vh=c6af0a3_92`,
    }

    return map[ico] ?? `${ASSETS_URL}/other/unknown.png?_vh=f0a959d_88`
  }

  static getFolderIcon(data: Pick<Api.FileApi.Res.Files['data'][number], 'fc'>): IconValue | undefined {
    if (Utils115.isFolder(data.fc)) {
      return I.FILE_FOLDER
    }
  }

  static getFileIcon(data: Pick<Api.FileApi.Res.Files['data'][number], 'fc' | 'iv' | 'ico' | 'vdi'>): FileIcon {
    if (Utils115.isVideo(data.iv)) {
      return Utils115.getVideoIcon(data.vdi ?? 0)
    }

    const folderIcon = Utils115.getFolderIcon(data)
    if (folderIcon) {
      return folderIcon
    }

    if (Utils115.isImage(data.ico)) {
      return I.FILE_IMAGE
    }

    return Utils115.getFileExtensionIcon(data.ico)
  }

  /** 获取视频图标 */
  static getVideoQuality(vdi: number) {
    switch (vdi) {
      case 1:
        return 'sd'
      case 2:
        return 'hd'
      case 3:
        return 'fhd'
      case 4:
        return '1080p'
      case 5:
        return '4k'
      case 100:
        return 'origin'
      default:
        return undefined
    }
  }

  /** 获取视频图标 */
  static getVideoIcon(vdi: number): IconUrl {
    const quality = this.getVideoQuality(vdi)
    if (quality) {
      return `https://cdnres.115.com/site/static/style_v10.0/file/images/file_type/video_quality/${quality}.svg`
    }
    return 'https://cdnres.115.com/site/static/style_v10.0/file/images/file_type/video/video.svg?_vh=b7ec486_88'
  }

  /** 是否是文件夹 */
  static isFolder(fc: number) {
    return fc === 0
  }

  /** 是否压缩包 */
  static isZip(ico: string) {
    return ['zip', 'rar', '7z', 'tar', 'gz'].includes(ico)
  }

  /** 是否是视频 */
  static isVideo(iv: number) {
    return iv === 1
  }

  /** 是否是图片 */
  static isImage(ico: string) {
    return ['jpg', 'jpeg', 'png', 'gif', 'bmp', 'webp', 'ico', 'svg', 'tif', 'tiff', 'heic', 'heif', 'heif-srgb', 'heif-srgb-alpha', 'heif-srgb-alpha-heic', 'heif-srgb-alpha-heif'].includes(ico)
  }

  /** 是否支持打开文档 */
  static isSupportOpenDoc(ico: string) {
    return ['txt', 'xlsx', 'docx', 'pptx', 'xls', 'doc', 'ppt', 'html', 'conf'].includes(ico)
  }

  /**
   * 获取打开文档的链接
   */
  static GetOpenDocUrl({
    pickCode,
    ico,
    sha1,
    shareId,
    from,
  }: {
    pickCode: string
    ico: string
    sha1: string
    shareId?: string
    from?: string
  }) {
    const params = new URLSearchParams()
    params.set('ct', 'preview')
    params.set('ac', 'location')
    params.set('pickcode', pickCode)
    params.set('sha1', sha1 || '')
    params.set('from', from || '')
    params.set('ico', ico)
    if (shareId) {
      params.set('share_id', shareId)
    }
    if (ico === 'txt') {
      params.set('t', '1')
    }
    return new URL(`?${params.toString()}`, Share.CONSTANT.URL_115.NORMAL)
  }

  /**
   * 获取图片CDN
   * @param url 图片url eg:"https://thumb.115.com/thumb/0/A3/BD/0A3BD157C130067049D84AD8E5E69C4101B68AFF_100?s=NkLS0OD1jgZRAfryUHHJ0g&t=1754144562"
   * @returns 图片CDN eg:https://cdnfileimg.116cd.cn/8bd8915c7ae68073d8c3b5c8c30f8215/688E1352/6857dc657e5155bb4ed9e7be1a450e6b8d3d161d?x-oss-process=style/100s
   */
  static getImageCDN(url: string): Promise<string> {
    return new Promise<string>((resolve, reject) => {
      const request = GM_xmlhttpRequest({
        url,
        method: 'GET',
        redirect: 'follow',
        onreadystatechange: (res) => {
          if (res.readyState > 1) {
            request.abort()
            console.log(res)
            resolve(res.finalUrl)
          }
        },
        onerror: (err) => {
          reject(err)
        },
      })
    })
  }

  /**
   * 移除OSS处理参数
   * @param url 图片url eg:https://cdnfileimg.116cd.cn/8bd8915c7ae68073d8c3b5c8c30f8215/688E1352/6857dc657e5155bb4ed9e7be1a450e6b8d3d161d?x-oss-process=style/100s
   * @returns 图片url eg:https://cdnfileimg.116cd.cn/8bd8915c7ae68073d8c3b5c8c30f8215/688E1352/6857dc657e5155bb4ed9e7be1a450e6b8d3d161d
   */
  static omitOssProcess(url: string) {
    return url.replace(/\?x-oss-process=.*$/, '')
  }

  static replaceOssProcess(url: string, process: string) {
    return url.replace(/\?x-oss-process=.*$/, `?x-oss-process=${process}`)
  }

  /**
   * 获取缩略图
   * @param url 缩略图url
   * @param size 缩略图大小，默认480, 可选100, 200, 480, 720, 1080, 1440, 2160
   * @returns 缩略图url
   */
  static getScaleThumbnail(url: string, size: number = 480) {
    return url.replace('_100', `_${size}`)
  }
}
