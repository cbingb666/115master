export function navigateMenu({
  event,
  root,
  itemSelector,
}: {
  event: KeyboardEvent
  root: HTMLElement | undefined
  itemSelector: string
}) {
  const { key } = event

  if (key !== 'ArrowDown' && key !== 'ArrowUp' && key !== 'Home' && key !== 'End' && key !== 'Tab')
    return

  event.preventDefault()
  if (!root)
    return

  const items = [...root.querySelectorAll<HTMLElement>(itemSelector)]

  if (key === 'Home') {
    items[0]?.focus()
    return
  }
  if (key === 'End') {
    items[items.length - 1]?.focus()
    return
  }

  const delta = key === 'ArrowUp' || (key === 'Tab' && event.shiftKey) ? -1 : 1
  const { activeElement } = document
  const index = items.findIndex(item => item === activeElement)
  const next = index === -1
    ? (delta > 0 ? 0 : items.length - 1)
    : (index + delta + items.length) % items.length

  items[next]?.focus()
}
