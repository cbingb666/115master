import type { VideoSource } from '@/components/XPlayer/types'
import { Button, Popup } from '@115master/ui'
import { computed, defineComponent, shallowRef, useId } from 'vue'
import UltraWordmark from '@/assets/ultra-wordmark.svg?component'
import { usePlayerContext } from '@/components/XPlayer/hooks/usePlayerProvide'
import PlayerControlSurface, { PLAYER_CONTROL_PANEL_GAP, usePlayerControlSurfaceAnchor } from './PlayerControlSurface'

export default defineComponent({
  name: 'QualityButton',

  setup() {
    const { source, shortcuts } = usePlayerContext()
    const menuVisible = shallowRef(false)
    const { surface, anchor } = usePlayerControlSurfaceAnchor()
    const id = useId()

    const NAME = '画质'

    const currentQuality = computed(() => {
      const current = source.current.value
      return current ? getDisplayQuality(current) : '自动'
    })

    const qualityTip = computed(() => {
      const tip = shortcuts.getShortcutsTip('qualityDown')
      return `${NAME}：${currentQuality.value}${tip}`
    })

    function toggleMenu() {
      menuVisible.value = !menuVisible.value
    }

    function getDisplayQuality(sourceValue: VideoSource) {
      const quality = sourceValue.displayQuality || sourceValue.quality
      return typeof quality === 'number' ? `${quality}P` : quality
    }

    function renderQualityLabel(quality: string | undefined) {
      return quality === 'Ultra'
        ? (
            <>
              <UltraWordmark class="h-4 w-11 shrink-0" aria-hidden="true" focusable="false" />
              <span class="sr-only">Ultra</span>
            </>
          )
        : <span class="min-w-0 truncate">{quality}</span>
    }

    async function handleQualityChange(sourceValue: VideoSource) {
      menuVisible.value = false
      await source.changeQuality(sourceValue)
    }

    return () => (
      <>
        <PlayerControlSurface ref={surface} toolbar>
          <Button
            variant="ghost"
            size="sm"
            class="w-20 shrink-0 rounded-full px-2 text-base font-semibold no-underline hover:no-underline!"
            title={qualityTip.value}
            aria-haspopup="menu"
            aria-expanded={menuVisible.value}
            aria-controls={id}
            onClick={toggleMenu}
          >
            {renderQualityLabel(currentQuality.value)}
          </Button>
        </PlayerControlSurface>
        <Popup
          {...{ id, role: 'menu' }}
          open={menuVisible.value}
          onUpdate:open={value => menuVisible.value = value}
          anchor={anchor.value}
          placement="top"
          gap={PLAYER_CONTROL_PANEL_GAP}
          aria-label={NAME}
          class="x-player-settings-surface rounded-2xl"
        >
          <ul class="flex min-w-32 flex-col gap-0.5 p-2" role="none">
            {source.list.value.map(item => (
              <li key={item.quality} role="none">
                <Button
                  variant="ghost"
                  size="sm"
                  block
                  {...{ role: 'menuitemradio' }}
                  class="min-h-9 justify-start rounded-lg border-0 px-2"
                  active={item.quality === source.current.value?.quality}
                  aria-checked={item.quality === source.current.value?.quality}
                  onClick={() => handleQualityChange(item)}
                >
                  {renderQualityLabel(getDisplayQuality(item))}
                </Button>
              </li>
            ))}
          </ul>
        </Popup>
      </>
    )
  },
})
