import type { Share } from '@115master/drive115'
import type { PropType } from 'vue'
import { defineComponent } from 'vue'
import { isImageExtension } from '@/utils/imageType'
import { icons } from './kinds'

type FileInfo = Pick<Share.Entity.FilesItem, 'fc' | 'iv' | 'ico' | 'n'>

export function fileKind(data: FileInfo) {
  if (!data.fc)
    return 'folder'
  const ext = (data.ico || data.n.split('.').pop() || '').toLowerCase()
  if (data.iv === 1 || /^(?:mp4|mkv|webm|avi|mov|wmv|flv|m4v|mpeg|mpg|rmvb|ts|m2ts)$/.test(ext))
    return 'video'
  if (isImageExtension(ext))
    return 'image'
  if (/^(?:srt|ssa|ass|sub|vtt|idx|sup|smi)$/.test(ext))
    return 'subtitle'
  if (/^(?:zip|rar|7z|tar|gz|bz2|xz|part|zst|iso|tgz)$/.test(ext))
    return 'archive'
  if (/^(?:mp3|flac|aac|ogg|m4a|wav|ape|wma|opus|alac|aiff|dts)$/.test(ext))
    return 'audio'
  if (/^(?:docx?|pptx?|xlsx?|txt|pdf|nfo|md|epub|rtf|html?|conf|csv|json|xml|mobi|odt)$/.test(ext))
    return 'document'
  return 'unknown'
}

export default defineComponent({
  name: 'FileKindIcon',
  props: {
    data: { type: Object as PropType<FileInfo>, required: true },
    fill: Boolean,
  },
  setup(props) {
    return () => {
      const kind = fileKind(props.data)
      return (
        <span
          aria-hidden="true"
          data-file-kind={kind}
          class={[
            'block aspect-square cursor-grab bg-contain bg-center bg-no-repeat',
            props.fill ? 'size-full' : 'group-data-[view-type=card]:h-[61%] group-data-[view-type=list]:size-[var(--file-thumbnail-size,3.5rem)]',
          ]}
          style={{ backgroundImage: `url("${icons[`./${kind}.svg`]}")` }}
        />
      )
    }
  },
})
