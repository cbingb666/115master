import { computed, defineComponent } from 'vue'
import { I, Icon } from '@/icons'
import { createMovieCodeIssueUrl } from '@/utils/movieCodeFeedback'

export default defineComponent({
  name: 'FileFeedback',
  props: {
    filename: { type: String, required: true },
  },
  emits: ['select'],
  setup(props, { emit }) {
    const issueUrl = computed(() => createMovieCodeIssueUrl(props.filename))
    return () => (
      <div class="space-y-4">
        <p class="ui-text-muted text-sm break-all">{props.filename}</p>
        <ul class="menu w-full p-0">
          <li>
            <a href={issueUrl.value} target="_blank" rel="noopener noreferrer" onClick={() => emit('select')}>
              <Icon name={I.FEEDBACK} size="sm" aria-hidden="true" />
              <span>影片代码提取错误</span>
              <Icon name={I.GITHUB} size="sm" class="ml-auto" aria-hidden="true" />
            </a>
          </li>
        </ul>
        <p class="ui-text-muted text-sm">选择反馈类型，将在 GitHub 打开反馈表单。</p>
      </div>
    )
  },
})
