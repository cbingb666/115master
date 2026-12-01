import type { LightboxInstance } from '@115master/ui'
import { Button, openLightbox } from '@115master/ui'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { h, onBeforeUnmount, render } from 'vue'
import preview from '../../../.storybook/preview'

const meta = preview.meta({
  title: 'UI/Lightbox',
  tags: ['test'],
})

const picture = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="480" height="320"><rect width="480" height="320" fill="#214d64"/><circle cx="240" cy="160" r="80" fill="#efcf90"/></svg>')}`

export const MixedContent = meta.story({
  name: '图片与自定义内容',
  render: () => ({
    components: { Button },
    setup() {
      let viewer: LightboxInstance | undefined
      function open() {
        viewer = openLightbox([
          { kind: 'image', src: picture, alt: '圆形图案' },
          {
            kind: 'custom',
            render(container) {
              render(h('div', { class: 'flex flex-col gap-2 rounded-box bg-base-100 p-6 text-base-content' }, [
                h('label', { for: 'lightbox-note' }, '图片备注'),
                h('input', { id: 'lightbox-note', class: 'input', placeholder: '填写备注' }),
                h(Button, { onClick: () => viewer?.goTo(0) }, () => '返回图片'),
              ]), container)
              return () => render(null, container)
            },
          },
        ])
      }
      onBeforeUnmount(() => viewer?.destroy())
      return { open }
    },
    template: '<Button @click="open">打开图库</Button>',
  }),
})

MixedContent.test('切换内容时表单接收按键，关闭后恢复焦点', async ({ canvasElement }) => {
  const trigger = within(canvasElement).getByRole('button', { name: '打开图库' })
  await userEvent.click(trigger)
  const body = within(canvasElement.ownerDocument.body)
  const modal = within(await body.findByRole('dialog'))
  await waitFor(() => expect(modal.getByRole('img', { name: '圆形图案' })).toBeVisible())
  await userEvent.click(modal.getByRole('button', { name: 'Next' }))
  const input = modal.getByRole('textbox', { name: '图片备注' })
  await userEvent.type(input, '示例{ArrowLeft}')
  await expect(input).toHaveFocus()
  await userEvent.click(modal.getByRole('button', { name: '返回图片' }))
  await waitFor(() => expect(modal.getByRole('img', { name: '圆形图案' })).toBeVisible())
  await userEvent.keyboard('{ArrowRight}')
  await expect(modal.getByRole('textbox', { name: '图片备注' })).toHaveValue('')
  await userEvent.keyboard('{Escape}')
  await waitFor(() => expect(body.queryByRole('dialog')).toBeNull())
  await expect(trigger).toHaveFocus()
})

MixedContent.test('从单张图片新增相邻图片时同步显示缩略图', async ({ canvasElement }) => {
  const trigger = within(canvasElement).getByRole('button', { name: '打开图库' })
  const slide = { kind: 'image', src: picture, thumbnail: picture } as const
  const viewer = openLightbox([slide], { trigger, thumbnails: true, transition: 'none' })
  try {
    viewer.insert(1, [slide])
    await expect(viewer.getThumbnail(1)).toHaveAttribute('src', picture)
    await userEvent.click(within(viewer.element).getByRole('button', { name: 'Slide to #2' }))
    await expect(viewer.index).toBe(1)
  }
  finally {
    viewer.destroy()
  }
})

MixedContent.test('预览解码失败后可在原位加载原图', async ({ canvasElement }) => {
  const trigger = within(canvasElement).getByRole('button', { name: '打开图库' })
  const original = URL.createObjectURL(await (await fetch(picture)).blob())
  const viewer = openLightbox([{ kind: 'image', src: 'data:image/svg+xml,broken', alt: '原图' }], { trigger, transition: 'none' })
  try {
    const image = viewer.image
    if (!image)
      throw new Error('Lightbox image is missing')
    const { signal } = new AbortController()
    await expect(image.whenReady(signal)).rejects.toThrow('图片无法显示')
    await expect(image.setPendingImage(original)).toBe(true)
    await image.whenReady(signal)
    await expect(within(viewer.element).getByRole('img', { name: '原图' })).toBeVisible()
    await expect(image.element.currentSrc).toBe(original)
  }
  finally {
    viewer.destroy()
    URL.revokeObjectURL(original)
  }
})
