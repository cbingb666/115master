// @vitest-environment jsdom
import type { Share } from '@115master/drive115'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp, h } from 'vue'
import FileItemContent from '../FileItemContent'

vi.mock('@/app/router', () => ({ router: { push: vi.fn() } }))

const apps: ReturnType<typeof createApp>[] = []

function mount(n: string, ns?: string) {
  const root = document.createElement('div')
  document.body.appendChild(root)
  const app = createApp({
    render: () => h(FileItemContent, {
      data: { n, ns, fc: 1 } as Share.Entity.FilesItem,
      pathSelect: false,
    }),
  })
  app.mount(root)
  apps.push(app)
  return root.querySelector<HTMLElement>('[title]')!
}

afterEach(() => {
  apps.splice(0).forEach(app => app.unmount())
  document.body.replaceChildren()
})

describe('fileItemContent search names', () => {
  it.each([
    '<em style="color:red;background:yellow">Test-0</em>',
    '<font color="red" style="background:yellow">Test-0</font>',
    '<mark>Test-0</mark>',
    '<span style="color:red;background-color:yellow">Test-0</span>',
  ])('renders server highlights as semantic marks without server presentation: %s', (html) => {
    const name = mount('Test-0 & notes.mp4', `${html} &amp; notes.mp4`)
    expect(name.textContent).toBe('Test-0 & notes.mp4')
    expect(name.title).toBe('Test-0 & notes.mp4')
    expect(name.querySelector('mark')?.textContent).toBe('Test-0')
    expect(name.querySelector('[style], [color], em, font')).toBeNull()
  })

  it('keeps multiple matches and nested text while dropping unrelated HTML and attributes', () => {
    const name = mount('Test-0 & Test-0.mp4', '<em onclick="alert(1)"><b>Test-0</b></em> &amp; <em>Test-0</em>.mp4<img src="invalid" onerror="alert(1)">')
    expect(name.textContent).toBe('Test-0 & Test-0.mp4')
    expect([...name.querySelectorAll('mark')].map(mark => mark.textContent)).toEqual(['Test-0', 'Test-0'])
    expect(name.querySelector('img, [onclick], [onerror]')).toBeNull()
  })

  it('renders filenames without server HTML as literal text', () => {
    const name = mount('<Test-0> & notes.mp4')
    expect(name.textContent).toBe('<Test-0> & notes.mp4')
    expect(name.title).toBe('<Test-0> & notes.mp4')
    expect(name.children).toHaveLength(0)
  })
})
