import type { PropType } from 'vue'
import type { FileIconData } from '@/components/FileIcon/resolveFileIcon'
import { defineComponent } from 'vue'
import FileIcon from '@/components/FileIcon/FileIcon'

/** 文件拖拽跟随预览：按数量渲染堆叠卡片和数量角标。 */
const FileDragPreview = defineComponent({
  name: 'FileDragPreview',
  props: {
    items: {
      type: Array as PropType<readonly FileIconData[]>,
      required: true,
    },
  },
  setup: (props) => {
    return () => {
      const count = props.items.length
      return (
        // 浅色主题仅用阴影塑形；根容器留出余量，避免阴影在捕获边缘截成直角。
        <div class="relative size-20 p-2 select-none">
          {count > 2 && (
            <div class="bg-base-100/70 [data-theme='dark']_&:border [data-theme='dark']_&:border-base-content/15 absolute size-14 translate-x-2.5 translate-y-2.5 rounded-xl shadow-sm" />
          )}
          {count > 1 && (
            <div class="bg-base-100/90 [data-theme='dark']_&:border [data-theme='dark']_&:border-base-content/15 absolute size-14 translate-x-[5px] translate-y-[5px] rounded-xl shadow-sm" />
          )}
          <div class="bg-base-100 [data-theme='dark']_&:border [data-theme='dark']_&:border-base-content/15 absolute flex size-14 items-center justify-center rounded-xl shadow-md">
            {!!count && <FileIcon data={props.items[0]} context="drag" />}
          </div>
          {count > 1 && (
            <span class="bg-primary text-primary-content absolute top-0 right-0 flex size-5 items-center justify-center rounded-full text-xs font-semibold">
              {count}
            </span>
          )}
        </div>
      )
    }
  },
})

export default FileDragPreview
