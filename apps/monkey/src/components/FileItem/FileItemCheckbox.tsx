import type { PropType } from 'vue'
import { useModalMonitor } from '@115master/ui'
import { defineComponent } from 'vue'

const FileItemCheckbox = defineComponent({
  name: 'FileItemCheckbox',
  props: {
    viewType: {
      type: String as PropType<'card' | 'list'>,
      default: 'list',
    },
    name: {
      type: String,
      required: true,
    },
    animate: {
      type: Boolean,
      required: true,
    },
    hoverSelect: {
      type: Boolean,
      default: false,
    },
    checked: {
      type: Boolean,
      required: true,
    },
    disabled: {
      type: Boolean,
      default: false,
    },
    pathSelect: {
      type: Boolean,
      required: true,
    },
    selectMode: {
      type: Boolean,
      required: true,
    },
    onChecked: {
      type: Function as PropType<(checked: boolean) => void>,
      default: () => {},
    },
    onEnter: {
      type: Function as PropType<() => void>,
      default: () => {},
    },
  },
  setup(props) {
    const modal = useModalMonitor()

    function handleCheckboxKeyDown(e: KeyboardEvent) {
      // 如果页面有打开的对话框或当前项禁用，则不处理键盘事件
      if (props.disabled || modal.active.value) {
        return
      }

      if (e.key === 'Enter') {
        e.preventDefault()
        props.onEnter?.()
      }
      // 允许空格键切换选中状态（checkbox的默认行为）
      else if (e.key === ' ') {
        e.preventDefault()
        props.onChecked?.(!props.checked)
      }
    }

    return () => (
      <label class={[
        `
          group-data-[view-type=card]:ui-z-cover
          group-data-[view-type=list]:ui-z-cover
          group-data-[view-type=card]:absolute group-data-[view-type=card]:top-3
          group-data-[view-type=card]:left-3 group-data-[view-type=card]:flex
          group-data-[view-type=card]:items-center group-data-[view-type=list]:absolute
          group-data-[view-type=list]:top-1/2 group-data-[view-type=list]:left-0
          group-data-[view-type=list]:flex group-data-[view-type=list]:w-9
          group-data-[view-type=list]:-translate-y-1/2 group-data-[view-type=list]:items-center
        `,
        props.disabled ? 'cursor-default' : 'cursor-pointer',
        props.animate
          ? 'group-data-[view-type=list]:transition-transform group-data-[view-type=list]:duration-300 group-data-[view-type=list]:ease-[var(--ui-ease-move)] motion-reduce:group-data-[view-type=list]:transition-none'
          : '',
        props.selectMode || (!props.disabled && props.hoverSelect)
          ? 'group-data-[view-type=list]:translate-x-[var(--main-content-gutter)]'
          : 'group-data-[view-type=list]:-translate-x-9',
        (props.disabled || !props.selectMode) && 'pointer-events-none',
        !props.disabled && !props.selectMode && (props.hoverSelect || props.viewType === 'card') && 'group-hover:pointer-events-auto group-has-[:focus-visible]:pointer-events-auto',
        !props.disabled && props.hoverSelect && !props.selectMode && 'opacity-0 group-hover:opacity-100 group-has-[:focus-visible]:opacity-100',
      ]}
      >
        <input
          class={[
            `
              checkbox checkbox-sm
              checked:bg-primary checked:text-primary-content
              checked:border-primary
              group-data-[view-type=card]:focus-visible:outline-primary
              group-data-[view-type=card]:transition-opacity group-data-[view-type=card]:duration-300
              group-data-[view-type=card]:ease-[var(--ui-ease-standard)]
              group-data-[view-type=list]:opacity-100
              motion-reduce:transition-none
            `,
            props.selectMode
              ? 'group-data-[view-type=card]:opacity-100'
              : 'group-data-[view-type=card]:opacity-0',
            !props.disabled && !props.selectMode && props.viewType === 'card' && 'group-data-[view-type=card]:group-hover:opacity-100 group-data-[view-type=card]:group-has-[:focus-visible]:opacity-100',
            !props.checked && `
              group-data-[view-type=card]:border-base-content/50
              group-data-[view-type=card]:bg-base-200
              group-data-[view-type=card]:hover:border-primary
              group-data-[view-type=card]:shadow-none
            `,
          ]}
          v-show={!props.pathSelect}
          checked={props.checked}
          disabled={props.disabled}
          tabindex={!props.disabled && (props.selectMode || props.hoverSelect || props.viewType === 'card') ? 0 : -1}
          type="checkbox"
          aria-label={`选择 ${props.name}`}
          onInput={(e) => {
            if (props.disabled)
              return
            props.onChecked?.((e.target as HTMLInputElement).checked)
          }}
          onKeydown={handleCheckboxKeyDown}
        />
        {/* 路径选择模式下的隐藏焦点元素 */}
        {/* {props.pathSelect && (
          <input
            style={{
              position: 'absolute',
              opacity: 0,
              pointerEvents: 'none',
              width: '1px',
              height: '1px',
            }}
            tabindex="0"
            type="checkbox"
            onKeydown={handleCheckboxKeyDown}
          />
        )} */}
      </label>
    )
  },
})

export default FileItemCheckbox
