import { useReducedMotion } from '@115master/ui'
import { defineComponent } from 'vue'
import { usePlayerContext } from '../../hooks/usePlayerProvide'

export default defineComponent({
  name: 'CaptureShutterFlash',

  setup() {
    const { capture } = usePlayerContext()
    const reducedMotion = useReducedMotion()

    return () => !reducedMotion.value && (
      <div
        data-app-capture-shutter=""
        data-active={capture.shutterFlashActive.value ? 'true' : 'false'}
        aria-hidden="true"
        class={[
          'ui-z-elevated pointer-events-none absolute inset-0 transition-opacity duration-120 ease-out',
          capture.shutterFlashActive.value ? 'opacity-100 duration-35' : 'opacity-0',
        ]}
        style={{
          boxShadow: 'inset 0 0 0 3px oklch(100% 0 0 / 0.88), inset 0 0 42px oklch(100% 0 0 / 0.26)',
          background: 'oklch(100% 0 0 / 0.07)',
        }}
      />
    )
  },
})
