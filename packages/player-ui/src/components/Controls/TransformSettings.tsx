import { Button } from '@115master/ui'
import { defineComponent } from 'vue'
import { usePlayerContext } from '../../hooks/usePlayerProvide'
import { I, Icon } from '../../icons'

const transformButtonClass = 'h-8 min-w-0 flex-1 rounded-lg px-2 focus-visible:-outline-offset-2'
const unselectedButtonClass = 'bg-base-content/5 enabled:hover:bg-(--ui-state-hover) enabled:active:bg-(--ui-state-pressed)'

export default defineComponent({
  name: 'TransformSettings',

  setup() {
    const { transform } = usePlayerContext()

    return () => (
      <div class="flex flex-col gap-2">
        <fieldset class="m-0 min-w-0 p-0">
          <legend
            class="text-base-content/70 mb-1.5 flex w-full items-center justify-between p-0 text-xs font-medium"
          >
            {'旋转 '}
            <span class="text-base-content/70 text-xs tabular-nums">
              {transform.rotate.value}
              °
            </span>
          </legend>
          <div class="flex gap-2">
            <Button
              variant="ghost"
              size="sm"
              class={[transformButtonClass, unselectedButtonClass]}
              aria-label="向左旋转"
              disabled={transform.rotate.value === -270}
              onClick={transform.left}
            >
              左转
            </Button>
            <Button
              variant="ghost"
              size="sm"
              class={[transformButtonClass, unselectedButtonClass]}
              aria-label="向右旋转"
              disabled={transform.rotate.value === 270}
              onClick={transform.right}
            >
              右转
            </Button>
          </div>
        </fieldset>
        <fieldset class="m-0 min-w-0 p-0">
          <legend class="text-base-content/70 mb-1.5 w-full p-0 text-xs font-medium">翻转</legend>
          <div class="flex gap-2">
            <Button
              variant={transform.flipX.value ? 'solid' : 'ghost'}
              color={transform.flipX.value ? 'primary' : 'default'}
              size="sm"
              active={transform.flipX.value}
              aria-pressed={transform.flipX.value}
              class={[transformButtonClass, !transform.flipX.value && unselectedButtonClass]}
              onClick={transform.toggleFlipX}
            >
              水平翻转
            </Button>
            <Button
              variant={transform.flipY.value ? 'solid' : 'ghost'}
              color={transform.flipY.value ? 'primary' : 'default'}
              size="sm"
              active={transform.flipY.value}
              aria-pressed={transform.flipY.value}
              class={[transformButtonClass, !transform.flipY.value && unselectedButtonClass]}
              onClick={transform.toggleFlipY}
            >
              垂直翻转
            </Button>
          </div>
        </fieldset>
        <Button
          variant="solid"
          size="sm"
          block
          class="x-player-settings-reset h-8 rounded-lg border-0 focus-visible:-outline-offset-2"
          aria-label="重置画面变换"
          disabled={transform.rotate.value === 0 && !transform.flipX.value && !transform.flipY.value}
          onClick={transform.normal}
        >
          <Icon
            name={I.RESTART}
            size="sm"
            aria-hidden="true"
          />
          重置
        </Button>
      </div>
    )
  },
})
