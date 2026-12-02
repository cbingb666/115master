import { defineComponent } from 'vue'
import { useDnd } from './useDnd'

/** 跟随图锚点：触摸时上抬，避免被手指遮挡（iOS 惯例） */
const TOUCH_LIFT = 64

/** 拖拽跟随图层：渲染 session.ghost() 并保留当前主题作用域。 */
const DndLayer = defineComponent({
  name: 'DndLayer',
  setup: () => {
    const dnd = useDnd()
    return () => {
      const s = dnd.session.value
      if (!s)
        return null
      const lift = s.pointerType === 'touch' ? TOUCH_LIFT : 0
      const x = s.x - s.offset.x
      const y = s.y - s.offset.y - lift
      const atPointer = s.feedback === 'pointer'
      return (
        <>
          <div
            class="pointer-events-none fixed inset-0"
            data-ui-dnd-cursor
            style="z-index:var(--ui-z-dnd)"
          />
          <div
            class={atPointer ? 'ui-z-dnd pointer-events-none fixed top-0 left-0' : undefined}
            style={atPointer
              ? `transform:translate3d(${x}px,${y}px,0)`
              : `position:fixed;left:${x}px;top:${y}px;pointer-events:none;z-index:var(--ui-z-dnd)`}
          >
            {s.ghost()}
          </div>
        </>
      )
    }
  },
})

export default DndLayer
