import type { PropType } from 'vue'
import type { IconValue } from '@/icons'
import { Image } from '@115master/ui'
import { defineComponent } from 'vue'
import FileIcon from '@/components/FileIcon/FileIcon'
import { Icon } from '@/icons'

const sizes = { sm: 'size-4', md: 'size-5', lg: 'size-6' } as const

/** 目录导航与快捷入口共用的图标、圆形头像和图片失败回退。 */
export default defineComponent({
  name: 'LocationIcon',
  props: {
    icon: String as PropType<IconValue>,
    cid: String,
    archive: Boolean,
    avatar: String,
    size: { type: String as PropType<keyof typeof sizes>, default: 'md' },
  },
  setup(props) {
    const icon = () => props.icon
      ? <Icon name={props.icon} size={props.size} />
      : <FileIcon data={{ fc: props.archive ? 1 : 0, cid: props.cid }} context="location" size={props.size} />
    return () => (
      <span aria-hidden="true" class={['block shrink-0', sizes[props.size]]}>
        {props.avatar
          ? (
              <Image
                src={props.avatar}
                class="border-base-content/10 size-full rounded-full border"
                imgClass="object-top"
                fit="cover"
                draggable={false}
                fallback={icon}
              />
            )
          : icon()}
      </span>
    )
  },
})
