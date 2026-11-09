import type { PropType } from 'vue'
import type { useDataFileInfo } from '@/pages/video/data/useDataFileInfo'
import type { useDataPlaylist } from '@/pages/video/data/useDataPlaylist'
import { computed, defineComponent } from 'vue'
import { RouterLink } from 'vue-router'
import { FileTag } from '@/components/FileTag'
import { I, Icon } from '@/icons'

export default defineComponent({
  name: 'HeaderTags',
  props: {
    fileInfo: { type: Object as PropType<ReturnType<typeof useDataFileInfo>>, required: true },
    playlist: { type: Object as PropType<ReturnType<typeof useDataPlaylist>>, required: true },
  },
  setup(props) {
    const tags = computed(() => props.playlist.state?.data.find(
      item => item.pc === props.fileInfo.state?.pick_code,
    )?.fl ?? [])

    return () => (
      tags.value.length
        ? (
            <div
              data-app-video-tags=""
              data-theme="dark"
              role="group"
              aria-label="文件标签"
              class="col-span-full grid min-w-0 grid-cols-[var(--x-player-header-columns,1.25rem_minmax(0,1fr))] items-start gap-x-2 bg-transparent text-[13px] leading-5"
            >
              <Icon
                name={I.TAG}
                size="sm"
                class="ui-text-muted mt-0.5 justify-self-start"
                {...{ role: 'img' }}
                aria-label="标签"
                aria-hidden="false"
              />
              <div class="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
                {tags.value.map(tag => (
                  <FileTag
                    key={tag.id}
                    as={RouterLink}
                    data-app-video-tag=""
                    class="py-0! text-[13px] leading-5 text-white hover:underline"
                    color={tag.color}
                    {...{ to: { name: 'drive', query: { tags: tag.id } } }}
                    aria-label={`筛选标签：${tag.name}`}
                  >
                    {tag.name}
                  </FileTag>
                ))}
              </div>
            </div>
          )
        : null
    )
  },
})
