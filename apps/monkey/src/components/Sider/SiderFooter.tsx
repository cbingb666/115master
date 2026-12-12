import type { PropType } from 'vue'
import { Button, Tooltip } from '@115master/ui'
import { defineComponent } from 'vue'
import { ABOUT_LINKS, ABOUT_SPONSOR } from '@/components/Preferences/aboutLinks'
import { useSponsorDialog } from '@/components/Sponsor'
import { I, Icon } from '@/icons'
import { buildOfficialDriveUrl, markStayOfficial } from '@/utils/defaultEntry'
import { openExternalLinkInTab } from '@/utils/openExternalLinkInTab'
import SiderMenuButton from './SiderMenuButton'

const RELATED_LINK_BUTTON_CLASS = 'ui-text-muted size-8 shrink-0 p-0 [@media(pointer:coarse)]:size-11'

const SiderFooter = defineComponent({
  name: 'SiderFooter',
  props: {
    beforeOpen: {
      type: Function as PropType<() => void | Promise<void>>,
      default: undefined,
    },
  },
  setup(props) {
    const openSponsor = useSponsorDialog()

    function handleReturnClick(event: MouseEvent) {
      if (event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey)
        return
      // 官方页重定向可能丢失 URL 参数，离开 Space 前先在当前标签页记录选择。
      markStayOfficial()
    }

    async function showSponsor() {
      await props.beforeOpen?.()
      openSponsor()
    }

    return () => (
      <div class="flex flex-none items-center justify-between gap-1">
        <Tooltip content="返回 115 官方页面" placement="top">
          <a
            class="btn ui-button btn-ghost btn-sm ui-text-muted gap-1 px-2 text-xs [@media(pointer:coarse)]:min-h-11"
            href={buildOfficialDriveUrl()}
            target="_self"
            onClick={handleReturnClick}
            aria-label="返回 115 官方页面"
          >
            <Icon name={I.LEFT} size="sm" class="shrink-0" aria-hidden="true" />
          </a>
        </Tooltip>
        <div class="flex items-center gap-1">
          {ABOUT_LINKS.map(({ href, icon, rel, title }) => (
            <Tooltip key={href} content={title} placement="top">
              <a
                class={['btn ui-button btn-ghost btn-sm', RELATED_LINK_BUTTON_CLASS]}
                href={href}
                target="_blank"
                rel={rel}
                aria-label={title}
                onClick={event => openExternalLinkInTab(event, href)}
              >
                <Icon name={icon} size="sm" aria-hidden="true" />
              </a>
            </Tooltip>
          ))}
          <Tooltip content={ABOUT_SPONSOR.title} placement="top">
            <Button
              variant="ghost"
              size="sm"
              aria-label={ABOUT_SPONSOR.title}
              aria-haspopup="dialog"
              class={RELATED_LINK_BUTTON_CLASS}
              onClick={showSponsor}
            >
              <Icon name={ABOUT_SPONSOR.icon} size="sm" aria-hidden="true" />
            </Button>
          </Tooltip>
          <SiderMenuButton beforeOpen={props.beforeOpen} />
        </div>
      </div>
    )
  },
})

export default SiderFooter
