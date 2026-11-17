import type { PropType } from 'vue'
import type { useDataFileInfo } from '@/pages/video/data/useDataFileInfo'
import type { useDataPlaylist } from '@/pages/video/data/useDataPlaylist'
import { computed, defineComponent } from 'vue'
import { FileTag } from '@/components/FileTag'

export default defineComponent({
  name: 'HeaderTags',
  props: {
    fileInfo: { type: Object as PropType<ReturnType<typeof useDataFileInfo>>, required: true },
    playlist: { type: Object as PropType<ReturnType<typeof useDataPlaylist>>, required: true },
    canEdit: Boolean,
  },
  emits: ['edit'],
  setup(props, { emit }) {
    const tags = computed(() => props.playlist.state?.data.find(
      item => item.pc === props.fileInfo.state?.pick_code,
    )?.fl ?? [])

    return () => (
      tags.value.length
        ? (
            <div
              data-app-video-tags=""
              role="group"
              aria-label="文件标签"
              class="col-span-full min-w-0 bg-transparent text-[13px] leading-5"
            >
              <div class="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
                {tags.value.map(tag => (
                  <button
                    key={tag.id}
                    type="button"
                    data-app-video-tag=""
                    class="cursor-pointer rounded-sm text-inherit outline-none hover:underline focus-visible:ring-2 focus-visible:ring-current disabled:cursor-default disabled:opacity-50"
                    disabled={!props.canEdit}
                    aria-label={`编辑标签：${tag.name}`}
                    onClick={() => emit('edit')}
                  >
                    <FileTag color={tag.color} class="py-0! text-[13px] leading-5 text-inherit">
                      {tag.name}
                    </FileTag>
                  </button>
                ))}
              </div>
            </div>
          )
        : null
    )
  },
})
