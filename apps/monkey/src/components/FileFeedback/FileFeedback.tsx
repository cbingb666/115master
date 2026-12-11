import { Button } from '@115master/ui'
import { computed, defineComponent, useId } from 'vue'
import { I, Icon } from '@/icons'
import { createMovieCodeIssueUrl } from '@/utils/movieCodeFeedback'
import { openExternalLinkInTab } from '@/utils/openExternalLinkInTab'

export default defineComponent({
  name: 'FileFeedback',
  props: {
    filename: { type: String, required: true },
  },
  emits: ['select', 'close'],
  setup(props, { emit }) {
    const issueUrl = computed(() => createMovieCodeIssueUrl(props.filename))
    const optionId = `feedback-option-${useId()}`
    return () => (
      <div class="space-y-4 px-5 pt-4 pb-5">
        <header class="flex items-center justify-between gap-4 sm:gap-6">
          <h2 class="text-lg leading-6 font-semibold">反馈错误</h2>
          <Button variant="ghost" size="sm" shape="square" aria-label="关闭反馈" title="关闭反馈" onClick={() => emit('close')}>
            <Icon name={I.CLOSE} size="sm" aria-hidden="true" />
          </Button>
        </header>
        <dl class="space-y-1">
          <dt class="ui-text-muted text-xs">反馈对象</dt>
          <dd dir="auto" class="app-file-name-wrap text-sm leading-5">{props.filename}</dd>
        </dl>
        <ul class="menu w-full p-0">
          <li>
            <a
              class="rounded-field bg-base-200 gap-3 px-3 py-3"
              href={issueUrl.value}
              target="_blank"
              rel="noopener noreferrer"
              aria-labelledby={optionId}
              aria-describedby={`${optionId}-description`}
              onClick={(event) => {
                openExternalLinkInTab(event, issueUrl.value)
                emit('select')
              }}
            >
              <Icon name={I.GITHUB} aria-hidden="true" />
              <span class="min-w-0">
                <span id={optionId} class="block font-medium">影片代码提取错误</span>
                <span id={`${optionId}-description`} class="ui-text-muted mt-1 block text-xs leading-5">在 GitHub 新标签页打开</span>
              </span>
              <Icon name={I.EXPORT} size="sm" class="ui-text-muted" aria-hidden="true" />
            </a>
          </li>
        </ul>
      </div>
    )
  },
})
