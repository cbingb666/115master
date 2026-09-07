import type { TagFormState } from '@/components/TagForm/TagFormContent'
import type { Tag } from '@/store/tagList'
import { Api, Core } from '@115master/drive115'
import { h, reactive } from 'vue'
import { useAppModal } from '@/app/modal'
import TagFormContent from '@/components/TagForm/TagFormContent'
import { useToast } from '@/components/Toast'
import { useTagStore } from '@/store/tagList'

const { LabelColor } = Api.TagApi.Req

export function useTagManagement() {
  const modal = useAppModal()
  const store = useTagStore()
  const toast = useToast()

  function open(tag?: Tag) {
    const immersive = !tag
    const form = reactive<TagFormState>({
      name: tag?.name ?? '',
      color: tag?.color ?? LabelColor.Blank,
      error: '',
      submitting: false,
    })
    modal.open({
      title: tag ? '编辑标签' : '新建标签',
      immersive,
      content: () => h(
        'div',
        { class: immersive && 'px-5 pt-20 pb-24 sm:pt-18' },
        h(TagFormContent, { form }),
      ),
      confirmText: tag ? '保存' : '创建',
      cancelText: '取消',
      closeOnBackdrop: true,
      onConfirm: async () => {
        if (form.submitting)
          return false
        const error = store.checkName(form.name, tag?.id)
        if (error) {
          form.error = error
          return false
        }
        form.submitting = true
        try {
          if (tag)
            await store.update(tag.id, form.name.trim(), form.color)
          else
            await store.create(form.name.trim(), form.color)
        }
        catch (cause) {
          form.error = Core.toDrive115Error(cause).message
          return false
        }
        finally {
          form.submitting = false
        }
      },
    })
  }

  async function remove(tag: Tag) {
    const confirmed = await modal.confirm({
      title: '删除标签',
      content: `确定删除「${tag.name}」吗？该标签会从所有关联文件移除，且不可恢复。`,
      confirmText: '删除',
      cancelText: '取消',
    })
    if (!confirmed)
      return
    try {
      await store.remove(tag.id)
    }
    catch (cause) {
      toast.error(Core.toDrive115Error(cause).message)
    }
  }

  return { open, remove }
}
