import type { Share } from '@115master/drive115'
import type { MaybeRefOrGetter } from 'vue'
import type { Subtitle } from '@/components/XPlayer/types'
import { onScopeDispose, shallowRef, toValue } from 'vue'
import { useFileBrowserDialog } from '@/components/FileBroswer/useFileBrowserDialog'
import { convertToUtf8Blob } from '@/utils/encoding'
import { getFilesItemId, getSubtitleFileFormat } from '@/utils/filesItem'
import { useDriveSubtitlePreview } from '../drive/useSubtitlePreview'

const extensions = ['srt', 'vtt', 'ass', 'ssa']
const maxFileSize = 5 * 1024 * 1024

/** 选择与下载网盘字幕；是否启用由播放器决定。 */
export function useSubtitleImport(options: { initialCid?: MaybeRefOrGetter<string> } = {}) {
  const browser = useFileBrowserDialog()
  const files = shallowRef<Share.Entity.FilesItem[]>([])
  const preview = useDriveSubtitlePreview({ items: files, active: true })
  let request: AbortController | undefined
  let disposed = false

  async function pick(): Promise<Subtitle | null> {
    if (disposed)
      return null
    request?.abort()
    const current = new AbortController()
    request = current
    try {
      const file = await browser.pick({
        intent: 'file',
        initialCid: toValue(options.initialCid) || '0',
        title: '选择字幕',
        extensions,
      })
      if (!file || current.signal.aborted)
        return null
      const format = getSubtitleFileFormat(file)
      if (!format || !extensions.includes(format))
        throw new Error('请选择 SRT、VTT、ASS 或 SSA 字幕文件')
      if (Number(file.s) > maxFileSize)
        throw new Error('字幕文件不能超过 5 MiB，请选择较小的文件')

      files.value = [file]
      const raw = await preview.load(getFilesItemId(file), current.signal)
      if (raw.size > maxFileSize)
        throw new Error('字幕文件不能超过 5 MiB，请选择较小的文件')
      const bytes = await raw.arrayBuffer()
      current.signal.throwIfAborted()
      return {
        id: `drive-subtitle:${file.fid}`,
        label: file.n,
        format,
        source: '网盘字幕',
        srclang: 'und',
        kind: 'subtitles',
        raw: convertToUtf8Blob(bytes, raw.type),
      }
    }
    catch (error) {
      if (current.signal.aborted)
        return null
      if (error instanceof Error && /^(?:请选择 SRT|字幕文件不能超过|未找到字幕文件|缺少文件提取码|字幕链接无效|字幕加载失败)/.test(error.message))
        throw error
      throw new Error('网盘字幕加载失败，请重试')
    }
    finally {
      if (request === current) {
        request = undefined
        files.value = []
      }
    }
  }

  onScopeDispose(() => {
    disposed = true
    request?.abort()
  })

  return { pick }
}
