// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { createApp, h, nextTick } from 'vue'
import { NfoDetails } from '../NfoDetails'

const viewer = vi.hoisted(() => ({ open: vi.fn() }))

vi.mock('@/components/ImagePreviewer', () => ({
  useImagePreviewer: () => viewer,
}))

function artwork(role: string, fid: string, name: string) {
  return {
    role,
    file: {
      fid,
      n: name,
      u: `https://example.invalid/${fid}.jpg`,
    },
  }
}

function dispatchPointer(target: EventTarget, type: string, clientX: number) {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX, button: 0 })
  Object.defineProperty(event, 'pointerType', { value: 'mouse' })
  Object.defineProperty(event, 'pointerId', { value: 1 })
  target.dispatchEvent(event)
}

describe('nfo details related artwork strip', () => {
  it('drags the related images strip from a thumbnail and suppresses the follow-up viewer click', async () => {
    const data = {
      title: '测试影片',
      kind: 'movie',
      originalTitle: '',
      movie: {},
      summary: '',
      meta: '',
      episode: '',
      ratings: '',
      rows: [],
      artwork: [
        artwork('poster', '1', '海报.jpg'),
        artwork('fanart', '2', '剧照一.jpg'),
        artwork('fanart', '3', '剧照二.jpg'),
        artwork('fanart', '4', '剧照三.jpg'),
      ],
    } as never
    const root = document.createElement('div')
    document.body.append(root)
    const app = createApp({ render: () => h(NfoDetails, { data }) })
    app.mount(root)
    await nextTick()

    const related = root.querySelector<HTMLElement>('[aria-label="相关图片"]')!
    expect(related.classList.contains('drag-scroll')).toBe(true)
    const strip = related.querySelectorAll<HTMLButtonElement>('button')
    expect(strip).toHaveLength(3)
    Object.defineProperty(related, 'scrollWidth', { configurable: true, value: 700 })
    Object.defineProperty(related, 'clientWidth', { configurable: true, value: 300 })
    let scrollLeft = 80
    Object.defineProperty(related, 'scrollLeft', {
      configurable: true,
      get: () => scrollLeft,
      set: (value) => {
        scrollLeft = value
      },
    })
    const now = vi.spyOn(performance, 'now').mockReturnValue(1000)

    const first = strip[0]!
    dispatchPointer(first, 'pointerdown', 240)
    dispatchPointer(window, 'pointermove', 180)
    expect(scrollLeft).toBe(140)
    expect(related.classList.contains('is-dragging')).toBe(true)
    dispatchPointer(window, 'pointerup', 180)
    expect(related.classList.contains('is-dragging')).toBe(false)

    first.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }))
    expect(viewer.open).not.toHaveBeenCalled()

    now.mockReturnValue(1200)
    first.click()
    expect(viewer.open).toHaveBeenCalledTimes(1)
    now.mockRestore()
    app.unmount()
    root.remove()
  })
})
