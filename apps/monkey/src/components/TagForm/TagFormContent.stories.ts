import type { TagFormState } from './TagFormContent'
import { Api } from '@115master/drive115'
import { Button, Dialog } from '@115master/ui'
import { reactive, ref, watch } from 'vue'
import preview from '../../../.storybook/preview'
import TagFormContent from './TagFormContent'

const meta = preview.type<{ args: { editing: boolean } }>().meta({
  title: 'App/TagFormContent',
  component: TagFormContent,
  args: {
    editing: false,
    form: {
      name: '',
      color: Api.TagApi.Req.LabelColor.Blank,
      error: '',
      submitting: false,
    } satisfies TagFormState,
  },
  argTypes: {
    editing: { control: 'boolean' },
    form: { control: 'object' },
  },
  render: args => ({
    components: { Button, Dialog, TagFormContent },
    setup() {
      const open = ref(false)
      const form = reactive({ ...args.form })
      watch(() => args.form, value => Object.assign(form, value), { deep: true })
      return { args, form, open }
    },
    template: `
      <Button @click="open = true">{{ args.editing ? '编辑标签' : '新建标签' }}</Button>
      <Dialog :open="open" :title="args.editing ? '编辑标签' : '新建标签'" close-on-backdrop @update:open="open = $event">
        <TagFormContent :form="form" />
        <template #actions>
          <Button variant="ghost" @click="open = false">取消</Button>
          <Button color="primary" variant="solid" @click="open = false">{{ args.editing ? '保存' : '创建' }}</Button>
        </template>
      </Dialog>
    `,
  }),
  parameters: {
    a11y: { test: 'error' },
    docs: {
      description: {
        component: '新建和编辑标签共用名称与颜色表单。名称使用无描边浅底，颜色保留明确的选中反馈；提交由弹窗调用方处理。',
      },
    },
  },
  tags: ['autodocs', 'test'],
})

export const Default = meta.story({ name: '新建标签' })

export const Edit = Default.extend({
  name: '编辑标签',
  args: {
    editing: true,
    form: {
      name: '资料',
      color: Api.TagApi.Req.LabelColor.Blue,
      error: '',
      submitting: false,
    },
  },
})
