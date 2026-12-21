const geometry = {
  main: 'h-2 rounded-full',
  immersive: 'h-1 rounded-none',
  pip: 'h-(--x-player-pip-progress-size) rounded-full',
  card: 'h-full rounded-full',
  gallery: 'h-full rounded-full',
}

export function ProgressTrack(props: {
  layout: keyof typeof geometry
  fraction: number
  pending: boolean
  expanded?: boolean
  preview?: { visible: boolean, fraction: number }
}) {
  const gallery = props.layout === 'gallery'
  return (
    <span
      class={[
        'relative block w-full overflow-hidden bg-[rgb(40_40_46_/0.65)] shadow-[0_1px_3px_rgb(0_0_0_/0.24)] backdrop-blur-md transition-[height] duration-150 ease-[var(--ui-ease-move)] motion-reduce:transition-none',
        props.expanded && props.layout === 'main' ? 'h-2.5 rounded-full' : geometry[props.layout],
      ]}
    >
      <span
        data-app-player-progress-value=""
        class={[
          'absolute h-full w-full origin-left bg-white transition-transform duration-100 ease-[var(--ui-ease-settle)] motion-reduce:transition-none',
          gallery && 'rounded-r-full',
          props.pending && 'transition-none',
        ]}
        style={{ transform: gallery ? `translateX(${(props.fraction - 1) * 100}%)` : `scaleX(${props.fraction})` }}
      />
      {props.preview && (
        <span
          v-show={props.preview.visible}
          data-app-player-progress-preview=""
          class="pointer-events-none absolute h-full w-full origin-left bg-white/25"
          style={{ transform: `scaleX(${props.preview.fraction})` }}
        />
      )}
    </span>
  )
}
