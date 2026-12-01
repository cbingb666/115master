import type { PropType } from 'vue'
import type { FileScore } from '@/utils/fileScore'
import { computed, defineComponent, ref, useId, watch } from 'vue'
import { I, Icon } from '@/icons'
import { fileScoreStars } from '@/utils/fileScore'

const clickTolerance = 6

export default defineComponent({
  name: 'FileRating',
  props: {
    score: Number as PropType<FileScore>,
    size: { type: String as PropType<'xs' | 'sm' | 'lg'>, default: 'sm' },
    editable: Boolean,
    disabled: Boolean,
    busy: Boolean,
  },
  emits: {
    change: (_score: FileScore) => true,
  },
  setup(props, { emit }) {
    const radioGroupName = useId()
    const instructionsId = `${radioGroupName}-instructions`
    const unavailable = computed(() => props.disabled || props.busy)
    const hoverScore = ref<FileScore>()
    const drag = ref<{
      pointerId: number
      score: FileScore
      repeatClickOrigin: { x: number, y: number, score: FileScore } | undefined
    }>()
    const currentScore = computed(() => props.score ?? 0)
    const displayedScore = computed(() => unavailable.value ? currentScore.value : drag.value?.score ?? hoverScore.value ?? currentScore.value)
    let suppressPointerClick = false

    function clearHover() {
      hoverScore.value = undefined
    }

    watch(unavailable, clearHover)

    function previewHover(event: PointerEvent, score: FileScore) {
      if (event.pointerType === 'mouse' && event.buttons === 0 && !drag.value && !unavailable.value)
        hoverScore.value = score
    }

    function commitScore(score: FileScore) {
      clearHover()
      if (!unavailable.value && score !== props.score)
        emit('change', score)
    }

    function selectRadio(event: Event, score: FileScore) {
      if (!(event.currentTarget instanceof HTMLInputElement))
        return

      const selected = event.currentTarget.closest('fieldset')
        ?.querySelector<HTMLInputElement>(`input[value="${props.score}"]`)
      if (selected)
        selected.checked = true
      else
        event.currentTarget.checked = false
      commitScore(score)
    }

    function updateDrag(event: PointerEvent) {
      const row = event.currentTarget
      const gesture = drag.value
      if (gesture?.pointerId !== event.pointerId || unavailable.value || !(row instanceof HTMLElement))
        return
      const { left, right, top, bottom, width } = row.getBoundingClientRect()
      if (width === 0) {
        gesture.repeatClickOrigin = undefined
        return
      }
      const { clientX, clientY } = event
      const index = Math.floor((clientX - left) / (width / fileScoreStars.length))
      const score = fileScoreStars[Math.min(index, fileScoreStars.length - 1)] ?? 0
      const origin = gesture.repeatClickOrigin
      if (origin) {
        const onSelectedStar = score === origin.score && clientX < right && clientY >= top && clientY < bottom
        const stillClick = onSelectedStar && Math.hypot(clientX - origin.x, clientY - origin.y) < clickTolerance
        if (!stillClick)
          gesture.repeatClickOrigin = undefined
      }
      gesture.score = score
    }

    function startDrag(event: PointerEvent) {
      clearHover()
      if (drag.value)
        return
      suppressPointerClick = false
      const row = event.currentTarget
      if (unavailable.value || !event.isPrimary || event.button !== 0 || !(row instanceof HTMLElement) || !row.setPointerCapture)
        return
      row.setPointerCapture(event.pointerId)
      event.preventDefault()
      suppressPointerClick = true
      const score = currentScore.value
      drag.value = {
        pointerId: event.pointerId,
        score,
        repeatClickOrigin: score > 0 ? { x: event.clientX, y: event.clientY, score } : undefined,
      }
      updateDrag(event)
    }

    function finishDrag(event: PointerEvent) {
      const gesture = drag.value
      if (gesture?.pointerId !== event.pointerId)
        return
      updateDrag(event)
      drag.value = undefined
      const row = event.currentTarget
      if (unavailable.value || !(row instanceof HTMLElement))
        return
      row.querySelector<HTMLInputElement>(`input[value="${gesture.score || 1}"]`)?.focus({ preventScroll: true })
      commitScore(gesture.repeatClickOrigin ? 0 : gesture.score)
    }

    function cancelDrag(event: PointerEvent) {
      if (drag.value?.pointerId === event.pointerId)
        drag.value = undefined
    }

    function handleClick(event: MouseEvent) {
      if (unavailable.value || (suppressPointerClick && event.detail !== 0)) {
        suppressPointerClick = false
        event.preventDefault()
        return
      }
      const input = event.target
      if (input instanceof HTMLInputElement && input.value === String(props.score)) {
        event.preventDefault()
        commitScore(0)
        input.focus({ preventScroll: true })
      }
    }

    function clearOnDelete(event: KeyboardEvent) {
      if (event.key !== 'Delete')
        return
      event.preventDefault()
      commitScore(0)
    }

    function star(value: FileScore) {
      const highlighted = value <= displayedScore.value
      return <Icon name={I.STAR_FILL} size={props.size} class={highlighted ? 'text-primary' : 'opacity-45'} aria-hidden="true" />
    }

    function renderRadio(score: FileScore) {
      return (
        <input
          class="peer sr-only"
          type="radio"
          name={radioGroupName}
          value={score}
          checked={score === props.score}
          aria-label={score === 0 ? '未评分' : `${score} 星`}
          onChange={event => selectRadio(event, score)}
        />
      )
    }

    return () => {
      if (!props.editable) {
        return (
          <span data-file-rating="" class="inline-flex shrink-0 items-center gap-0.5" role="img" aria-label={`评分 ${currentScore.value} 星，满分 5 星`}>
            {fileScoreStars.map(value => <span key={value} class="inline-flex" aria-hidden="true">{star(value)}</span>)}
          </span>
        )
      }

      return (
        <fieldset
          data-file-rating=""
          disabled={props.disabled}
          aria-disabled={props.busy || undefined}
          aria-busy={props.busy || undefined}
          aria-describedby={instructionsId}
          class="w-full max-w-55 min-w-0 disabled:opacity-60"
          onKeydown={clearOnDelete}
        >
          <legend class="sr-only">文件评分</legend>
          <span id={instructionsId} class="sr-only">再次点击已选星级、向左滑出星星区域或按 Delete 键可清除评分。</span>
          {renderRadio(0)}
          <div
            class="peer-focus-visible:outline-primary flex touch-pan-y select-none peer-focus-visible:outline-2"
            onPointerdown={startDrag}
            onPointermove={updateDrag}
            onPointerleave={clearHover}
            onPointerup={finishDrag}
            onPointercancel={cancelDrag}
            onLostpointercapture={(event) => {
              if (event.target === event.currentTarget)
                cancelDrag(event)
            }}
            onClick={handleClick}
          >
            {fileScoreStars.map(value => (
              <label
                key={value}
                class={['min-w-0 flex-1', unavailable.value ? 'cursor-default' : 'cursor-pointer']}
                onPointermove={event => previewHover(event, value)}
              >
                {renderRadio(value)}
                <span class="rounded-field peer-focus-visible:outline-primary flex h-[var(--app-file-rating-target-height,2.75rem)] items-center justify-center peer-focus-visible:outline-2 [&_svg]:max-w-full">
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
