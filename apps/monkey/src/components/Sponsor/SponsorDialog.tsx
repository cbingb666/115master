import { Modal, useReducedMotion } from '@115master/ui'
import { defineComponent, onUnmounted, ref, shallowRef } from 'vue'
import PKG from '@/../package.json'
import SponsorArtwork from './sponsor-artwork.svg?skipsvgo'
import styles from './SponsorDialog.module.css'

const visible = ref(false)

export function useSponsorDialog() {
  return () => {
    visible.value = true
  }
}

export const SponsorDialog = defineComponent({
  name: 'SponsorDialog',

  setup() {
    const closeButton = shallowRef<HTMLButtonElement>()
    const reducedMotion = useReducedMotion()

    function close() {
      visible.value = false
    }

    onUnmounted(close)

    return () => (
      <Modal
        class={styles.modal}
        open={visible.value}
        label="赞助 115Master"
        initialFocus={() => closeButton.value}
        onUpdate:open={(open) => {
          visible.value = open
        }}
      >
        <article class={styles.poster}>
          <SponsorArtwork
            class={[styles.artwork, !reducedMotion.value && styles.animated]}
            aria-hidden="true"
            focusable="false"
          />
          <button ref={closeButton} class={styles.close} type="button" aria-label="关闭" onClick={close}>
            <svg width={18} height={18} viewBox="0 0 18 18" fill="none" aria-hidden="true">
              <path d="m4.5 4.5 9 9m0-9-9 9" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" />
            </svg>
          </button>
          <div class={styles.caption}>
            <h2 class={styles.title}>让 115Master 继续发光</h2>
            <a
              class={styles.cta}
              href={PKG.funding}
              target="_blank"
              rel="noopener noreferrer"
              onClick={close}
            >
              前往赞助
              <svg width={16} height={16} viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <path d="M4 12 12 4M6 4h6v6" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" />
              </svg>
            </a>
          </div>
        </article>
      </Modal>
    )
  },
})
