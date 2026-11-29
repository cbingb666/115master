import type { PropType } from 'vue'
import type { FileScore } from '@/utils/fileScore'
import { defineComponent, useId } from 'vue'
import { I, Icon } from '@/icons'
import { fileScoreStars } from '@/utils/fileScore'

const clickTolerance = 6

export default defineComponent({
  name: 'FileRating',
  props: {
    score: { type: Number as PropType<FileScore>, required: true },
    size: { type: String as PropType<'xs' | 'sm' | 'lg'>, default: 'sm' },
    editable: Boolean,
    disabled: Boolean,
  },
  emits: {
    change: (_score: FileScore) => true,
  },
  setup(props, { emit }) {
    const radioGroupName = useId()
    const instructionsId = `${radioGroupName}-instructions`
    let drag: {
      pointerId: number
      startScore: FileScore
      score: FileScore
      repeatClickOrigin: { x: number, y: number } | undefined
    } | undefined
    let suppressPointerClick = false

    function updateDrag(event: PointerEvent) {
      const row = event.currentTarget
      if (drag?.pointerId !== event.pointerId || props.disabled || !(row instanceof HTMLElement))
        return
      const { left, right, top, bottom, width } = row.getBoundingClientRect()
      if (width === 0) {
        drag.repeatClickOrigin = undefined
        return
      }
      const { clientX, clientY } = event
      const index = Math.floor((clientX - left) / (width / fileScoreStars.length))
      const score = fileScoreStars[Math.min(index, fileScoreStars.length - 1)] ?? 0
      const origin = drag.repeatClickOrigin
      if (origin) {
        const onSelectedStar = score === drag.startScore && clientX < right && clientY >= top && clientY < bottom
        const stillClick = onSelectedStar && Math.hypot(clientX - origin.x, clientY - origin.y) < clickTolerance
        if (!stillClick)
          drag.repeatClickOrigin = undefined
      }
      if (score !== drag.score) {
        drag.score = score
        emit('change', score)
      }
    }

    function startDrag(event: PointerEvent) {
      if (drag)
        return
      suppressPointerClick = false
      const row = event.currentTarget
      if (props.disabled || !event.isPrimary || event.button !== 0 || !(row instanceof HTMLElement) || !row.setPointerCapture)
        return
      row.setPointerCapture(event.pointerId)
      event.preventDefault()
      suppressPointerClick = true
      drag = {
        pointerId: event.pointerId,
        startScore: props.score,
        score: props.score,
        repeatClickOrigin: props.score > 0 ? { x: event.clientX, y: event.clientY } : undefined,
      }
      updateDrag(event)
    }

    function finishDrag(event: PointerEvent) {
      const gesture = drag
      if (gesture?.pointerId !== event.pointerId)
        return
      updateDrag(event)
      drag = undefined
      const row = event.currentTarget
      if (props.disabled || !(row instanceof HTMLElement))
        return
      if (gesture.repeatClickOrigin)
        emit('change', 0)
      row.querySelector<HTMLInputElement>(`input[value="${gesture.score || 1}"]`)?.focus({ preventScroll: true })
    }

    function cancelDrag(event: PointerEvent) {
      if (drag?.pointerId !== event.pointerId)
        return
      const { score, startScore } = drag
      drag = undefined
      if (!props.disabled && score !== startScore)
        emit('change', startScore)
    }

    function handleClick(event: MouseEvent) {
      if (suppressPointerClick && event.detail !== 0) {
        suppressPointerClick = false
        event.preventDefault()
        return
      }
      const input = event.target
      if (!props.disabled && input instanceof HTMLInputElement && input.value === String(props.score)) {
        event.preventDefault()
        emit('change', 0)
        input.focus({ preventScroll: true })
      }
    }

    function clearOnDelete(event: KeyboardEvent) {
      if (event.key !== 'Delete' || props.disabled)
        return
      event.preventDefault()
      emit('change', 0)
    }

    function star(value: FileScore) {
      const filled = value <= props.score
      return <Icon name={filled ? I.STAR_FILL : I.STAR} size={props.size} class={filled ? 'text-warning' : 'opacity-45'} aria-hidden="true" />
    }

    return () => {
      if (!props.editable) {
        return (
          <span data-file-rating="" class="inline-flex shrink-0 items-center gap-0.5" role="img" aria-label={`评分 ${props.score} 星，满分 5 星`}>
            {fileScoreStars.map(value => <span key={value} class="inline-flex" aria-hidden="true">{star(value)}</span>)}
          </span>
        )
      }

      return (
        <fieldset
          data-file-rating=""
          disabled={props.disabled}
          aria-describedby={instructionsId}
          class="w-full max-w-55 min-w-0 disabled:opacity-60"
          onKeydown={clearOnDelete}
        >
          <legend class="sr-only">文件评分</legend>
          <span id={instructionsId} class="sr-only">再次点击已选星级、向左滑出星星区域或按 Delete 键可清除评分。</span>
          <input
            class="peer sr-only"
            type="radio"
            name={radioGroupName}
            value={0}
            checked={props.score === 0}
            aria-label="未评分"
            onChange={() => emit('change', 0)}
          />
          <div
            class="peer-focus-visible:outline-primary flex touch-pan-y select-none peer-focus-visible:outline-2"
            onPointerdown={startDrag}
            onPointermove={updateDrag}
            onPointerup={finishDrag}
            onPointercancel={cancelDrag}
            onLostpointercapture={(event) => {
              if (event.target === event.currentTarget)
                cancelDrag(event)
            }}
            onClick={handleClick}
          >
            {fileScoreStars.map(value => (
              <label key={value} class="min-w-0 flex-1 cursor-pointer has-[:disabled]:cursor-default">
                <input
                  class="peer sr-only"
                  type="radio"
                  name={radioGroupName}
                  value={value}
                  checked={value === props.score}
                  aria-label={`${value} 星`}
                  onChange={() => emit('change', value)}
                />
                <span class="rounded-field hover:bg-base-content/5 peer-focus-visible:outline-primary flex h-11 items-center justify-center peer-focus-visible:outline-2 peer-disabled:bg-transparent">
                  {star(value)}
                </span>
              </label>
            ))}
          </div>
        </fieldset>
      )
    }
  },
})
