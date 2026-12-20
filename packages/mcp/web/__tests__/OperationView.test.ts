import type { ProtectedOperation } from '../../src/protectedOperations.ts'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp, nextTick } from 'vue'
import { OperationView } from '../OperationView.tsx'

const apps: ReturnType<typeof createApp>[] = []

afterEach(() => {
  for (const app of apps.splice(0))
    app.unmount()
  vi.restoreAllMocks()
})

function jsonResponse(payload: unknown, ok = true, status = ok ? 200 : 400): Response {
  return {
    ok,
    status,
    json: vi.fn().mockResolvedValue(payload),
  } as unknown as Response
}

function mountOperation(operation: ProtectedOperation, token = 'op-bearer-token') {
  const root = document.createElement('div')
  const app = createApp(OperationView, { token, operation })
  apps.push(app)
  app.mount(root)
  return { root, app }
}

function findButton(root: HTMLElement, label: string): HTMLButtonElement | undefined {
  return [...root.querySelectorAll('button')].find(item => item.textContent?.trim() === label)
}

async function settle(): Promise<void> {
  await Promise.resolve()
  await nextTick()
  await Promise.resolve()
  await nextTick()
}

describe('mcp web OperationView', () => {
  it('renders operation details and input constraints for trash_delete, trash_empty, and archive_extract', () => {
    const trashDelete = mountOperation({ kind: 'trash_delete', ids: ['id-1', 'id-2'] })
    expect(trashDelete.root.querySelector('h1')?.textContent).toBe('永久删除回收站项目')
    expect(trashDelete.root.textContent).toContain('id-1、id-2')
    expect(trashDelete.root.textContent).toContain('此操作无法恢复')
    const trashInput = trashDelete.root.querySelector<HTMLInputElement>('input[type="password"]')!
    expect(trashInput.getAttribute('pattern')).toBe('[0-9]{6}')
    expect(trashInput.getAttribute('maxlength')).toBe('6')
    expect(findButton(trashDelete.root, '确认永久删除')).toBeDefined()

    const trashEmpty = mountOperation({ kind: 'trash_empty' })
    expect(trashEmpty.root.querySelector('h1')?.textContent).toBe('清空回收站')
    expect(trashEmpty.root.textContent).toContain('此操作无法恢复')

    const archive = mountOperation({ kind: 'archive_extract', pick_code: 'pk-archive-9' })
    expect(archive.root.querySelector('h1')?.textContent).toBe('解锁压缩包')
    expect(archive.root.textContent).toContain('pk-archive-9')
    expect(archive.root.textContent).not.toContain('此操作无法恢复')
    const archiveInput = archive.root.querySelector<HTMLInputElement>('input[type="password"]')!
    expect(archiveInput.getAttribute('pattern')).toBeNull()
    expect(archiveInput.getAttribute('maxlength')).toBe('4096')
    expect(findButton(archive.root, '确认解锁')).toBeDefined()
  })

  it('submits password with Bearer token, clears input while busy, blocks duplicate submits, and finishes on success', async () => {
    let resolveFetch!: (response: Response) => void
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementationOnce(() => new Promise((resolve) => {
      resolveFetch = resolve
    }))

    const { root } = mountOperation({ kind: 'trash_empty' }, 'secret-bearer-1')
    const input = root.querySelector<HTMLInputElement>('input[type="password"]')!
    input.value = '123456'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    await nextTick()

    const form = root.querySelector('form')!
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    await nextTick()

    expect(fetchSpy).toHaveBeenCalledOnce()
    expect(fetchSpy).toHaveBeenCalledWith('/operation/submit', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer secret-bearer-1',
      },
      body: JSON.stringify({ password: '123456' }),
    })
    expect(input.value).toBe('')
    expect(findButton(root, '确认永久删除')?.disabled).toBe(true)

    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    expect(fetchSpy).toHaveBeenCalledOnce()

    resolveFetch(jsonResponse({ status: 'complete', response: { isError: false } }))
    await settle()

    expect(root.querySelector('form')).toBeNull()
    const status = root.querySelector('[role="status"]')!
    expect(status.classList.contains('alert-success')).toBe(true)
    expect(status.textContent).toBe('操作已完成，可以关闭此页。')
  })

  it('cancels operation via Bearer POST /operation/cancel and hides the form', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(jsonResponse({ status: 'cancelled' }))
    const { root } = mountOperation({ kind: 'archive_extract', pick_code: 'pk-1' }, 'cancel-token-2')

    findButton(root, '取消')!.click()
    await settle()

    expect(fetchSpy).toHaveBeenCalledWith('/operation/cancel', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer cancel-token-2',
      },
      body: JSON.stringify({}),
    })
    expect(root.querySelector('form')).toBeNull()
    const status = root.querySelector('[role="status"]')!
    expect(status.classList.contains('alert-success')).toBe(true)
    expect(status.textContent).toBe('已取消，未执行操作。')
  })

  it.each([
    { label: 'expired HTTP error', response: jsonResponse({ error: '请求已过期或已撤销' }, false, 410) },
    { label: 'backend tool failure response.isError', response: jsonResponse({ status: 'complete', response: { isError: true } }, true, 200) },
  ])('marks operation failed and terminates form on $label', async ({ response }) => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(response)
    const { root } = mountOperation({ kind: 'trash_empty' }, 'err-token-3')

    root.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    await settle()

    expect(root.querySelector('form')).toBeNull()
    const status = root.querySelector('[role="status"]')!
    expect(status.classList.contains('alert-error')).toBe(true)
    expect(status.textContent).toBe('操作未完成。请返回客户端查看结果并核对网盘，再决定是否重新发起。')
  })

  it('marks operation uncertain and terminates form when fetch rejects', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValueOnce(new TypeError('Failed to fetch'))
    const { root } = mountOperation({ kind: 'archive_extract', pick_code: 'pk-2' }, 'net-token-4')

    root.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    await settle()

    expect(root.querySelector('form')).toBeNull()
    const status = root.querySelector('[role="status"]')!
    expect(status.classList.contains('alert-error')).toBe(true)
    expect(status.textContent).toBe('无法确认操作结果。请返回客户端查询状态并核对网盘，不要直接重复操作。')
  })
})
