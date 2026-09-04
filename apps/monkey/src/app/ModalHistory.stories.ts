import { Button, createModalService, ModalHost } from '@115master/ui'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { computed, ref } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import preview from '../../.storybook/preview'
import { createAppModalService } from './modalAdapter'
import { instrumentModalRouter, modalMarker } from './testing/modalRouter'

const meta = preview.meta({
  title: 'App/Modal history adapter',
  parameters: {
    modalHost: false,
    docs: {
      description: {
        component:
          'Monkey 使用内存 Router 组合公共 Modal service，验证嵌套 history、浏览器后退和前向业务路由的应用边界。',
      },
    },
  },
  tags: ['autodocs', 'test'],
})

export const NestedAndForwardNavigation = meta.story({
  render: () => ({
    components: { Button, ModalHost },
    setup() {
      const source = createRouter({
        history: createMemoryHistory(),
        routes: [
          { path: '/', component: { render: () => null } },
          { path: '/tags', component: { render: () => null } },
        ],
      })
      const listeners = ref(0)
      const failure = ref('none')
      const parentResult = ref('idle')
      const childResult = ref('idle')
      const observed = instrumentModalRouter(source, (count) => {
        listeners.value = count
      })
      const router = observed.router
      const modal = createAppModalService(
        createModalService({
          messages: {
            confirm: '确认',
            cancel: '取消',
            inputLabel: '输入',
            requiredError: '此项为必填。',
          },
          onError: (cause) => {
            failure.value = cause instanceof Error ? cause.message : String(cause)
          },
        }),
        router,
        (cause) => {
          failure.value = cause instanceof Error ? cause.message : String(cause)
        },
      )
      const route = computed(() => {
        return `${source.currentRoute.value.path}:${modalMarker(source) ?? 'none'}`
      })
      const openParent = () => {
        parentResult.value = 'idle'
        const handle = modal.open({
          title: 'History parent',
          content: 'The parent remains active while its child marker is current.',
          history: true,
        })

        void handle.closed.then((outcome) => {
          parentResult.value = outcome.reason
        })
      }
      const openChild = () => {
        childResult.value = 'idle'
        const handle = modal.open({
          title: 'History child',
          content: 'Back closes this child before its parent.',
          history: true,
        })

        void handle.closed.then((outcome) => {
          childResult.value = outcome.reason
        })
      }

      void source.push('/')

      return {
        childResult,
        modal,
        failure,
        listeners,
        openChild,
        openParent,
        parentResult,
        route,
        router,
      }
    },
    template: `
      <ModalHost :service="modal">
        <main aria-label="Modal history integration" class="flex flex-wrap gap-3 p-6">
          <Button @click="openParent">Open history parent</Button>
          <Button @click="openChild">Open history child</Button>
          <Button @click="router.back()">Back route</Button>
          <Button @click="router.push('/tags')">Navigate to tags</Button>
          <output aria-live="polite" data-modal-history-route>{{ route }}</output>
          <output aria-live="polite" data-modal-history-parent>{{ parentResult }}</output>
          <output aria-live="polite" data-modal-history-child>{{ childResult }}</output>
          <output aria-live="polite" data-modal-history-listeners>{{ listeners }}</output>
          <output aria-live="polite" data-modal-history-error>{{ failure }}</output>
        </main>
      </ModalHost>
    `,
  }),
})

NestedAndForwardNavigation.test('proves nested and forward navigation history cleanup', async ({ canvasElement }) => {
  const canvas = within(canvasElement)
  const route = canvasElement.querySelector<HTMLOutputElement>('[data-modal-history-route]')
  const parent = canvasElement.querySelector<HTMLOutputElement>('[data-modal-history-parent]')
  const child = canvasElement.querySelector<HTMLOutputElement>('[data-modal-history-child]')
  const listeners = canvasElement.querySelector<HTMLOutputElement>('[data-modal-history-listeners]')

  if (!route || !parent || !child || !listeners)
    throw new Error('Modal history integration outputs are missing')

  await waitFor(() => expect(route).toHaveTextContent('/:none'))
  await userEvent.click(canvas.getByRole('button', { name: 'Open history parent' }))
  await waitFor(() => expect(route.textContent?.startsWith('/:modal-')).toBe(true))
  const parentMarker = route.textContent
  const parentDialog = canvasElement.querySelector<HTMLElement>('dialog')

  if (!parentDialog)
    throw new Error('History parent dialog is missing')

  await userEvent.click(canvas.getByRole('button', { name: 'Open history child' }))
  await waitFor(() => expect(route.textContent).not.toBe(parentMarker))
  await waitFor(() => expect(parentDialog).toHaveAttribute('data-ui-modal-state', 'suspended'))
  await expect(canvasElement.querySelectorAll('dialog[open]')).toHaveLength(1)
  await expect(parentDialog).toHaveAttribute('inert')
  await expect(parent).toHaveTextContent('idle')

  await userEvent.click(canvas.getByRole('button', { name: 'Back route' }))
  await waitFor(() => expect(child).toHaveTextContent('programmatic'))
  await waitFor(() => expect(route).toHaveTextContent(parentMarker ?? ''))
  await expect(canvasElement.querySelectorAll('dialog[open]')).toHaveLength(1)
  await expect(parentDialog).not.toHaveAttribute('inert')
  await expect(parent).toHaveTextContent('idle')

  await userEvent.click(canvas.getByRole('button', { name: 'Back route' }))
  await waitFor(() => expect(parent).toHaveTextContent('programmatic'))
  await waitFor(() => expect(listeners).toHaveTextContent('0'))

  await userEvent.click(canvas.getByRole('button', { name: 'Open history parent' }))
  await waitFor(() => expect(route.textContent?.startsWith('/:modal-')).toBe(true))
  const staleMarker = route.textContent

  await userEvent.click(canvas.getByRole('button', { name: 'Navigate to tags' }))
  await waitFor(() => expect(route).toHaveTextContent('/tags:none'))
  await waitFor(() => expect(parent).toHaveTextContent('programmatic'))
  await expect(listeners).toHaveTextContent('0')

  await userEvent.click(canvas.getByRole('button', { name: 'Back route' }))
  await waitFor(() => expect(route).toHaveTextContent(staleMarker ?? ''))
  await expect(canvasElement.querySelectorAll('dialog[open]')).toHaveLength(0)
  await expect(listeners).toHaveTextContent('0')
})
