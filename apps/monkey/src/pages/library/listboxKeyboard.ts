import { nextTick } from 'vue'

type ListboxFocusTarget = 'selected' | 'first' | 'last' | 'next' | 'prev'

function listboxOptions(menu: HTMLElement): HTMLElement[] {
  return [...menu.querySelectorAll<HTMLElement>('[role="option"]:not([aria-disabled="true"])')]
}

function focusListboxOption(menu: HTMLElement, target: ListboxFocusTarget) {
  const options = listboxOptions(menu)
  if (!options.length)
    return
  if (target === 'first') {
    options[0]!.focus()
    return
  }
  if (target === 'last') {
    options[options.length - 1]!.focus()
    return
  }
  const activeIndex = options.indexOf(document.activeElement as HTMLElement)
  if (target === 'next') {
    const nextIndex = activeIndex < 0 ? 0 : (activeIndex + 1) % options.length
    options[nextIndex]!.focus()
    return
  }
  if (target === 'prev') {
    const prevIndex = activeIndex < 0 ? options.length - 1 : (activeIndex - 1 + options.length) % options.length
    options[prevIndex]!.focus()
    return
  }
  const selected = options.find(option => option.getAttribute('aria-selected') === 'true')
  const targetOption = selected ?? options[0]!
  targetOption.focus()
}

export function focusOpenListbox(root: HTMLElement | null | undefined, target: ListboxFocusTarget = 'selected') {
  const menu = root?.querySelector<HTMLElement>('[data-listbox-menu]')
  if (menu)
    focusListboxOption(menu, target)
}

export function restoreListboxTriggerSoon(trigger: HTMLElement | null | undefined) {
  void nextTick(() => {
    if (trigger?.isConnected)
      trigger.focus()
  })
}

export function handleListboxTriggerKeydown(event: KeyboardEvent) {
  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp')
    return
  event.preventDefault()
  const trigger = event.currentTarget as HTMLElement
  const root = trigger.closest<HTMLElement>('[data-listbox-root]')
  const menu = root?.querySelector<HTMLElement>('[data-listbox-menu]')
  if (menu) {
    focusListboxOption(menu, event.key === 'ArrowDown' ? 'first' : 'last')
    return
  }
  trigger.click()
  void nextTick(() => focusOpenListbox(root, 'selected'))
}

export function handleListboxMenuKeydown(event: KeyboardEvent) {
  const menu = event.currentTarget as HTMLElement
  const root = menu.closest<HTMLElement>('[data-listbox-root]')
  const trigger = root?.querySelector<HTMLElement>('[data-listbox-trigger]')
  switch (event.key) {
    case 'ArrowDown':
      event.preventDefault()
      focusListboxOption(menu, 'next')
      break
    case 'ArrowUp':
      event.preventDefault()
      focusListboxOption(menu, 'prev')
      break
    case 'Home':
      event.preventDefault()
      focusListboxOption(menu, 'first')
      break
    case 'End':
      event.preventDefault()
      focusListboxOption(menu, 'last')
      break
    case 'Escape':
      event.preventDefault()
      event.stopPropagation()
      trigger?.click()
      trigger?.focus()
      break
    case 'Tab':
      trigger?.click()
      break
    case 'Enter':
    case ' ': {
      const active = document.activeElement as HTMLElement | null
      if (active && active.getAttribute('role') === 'option' && menu.contains(active)) {
        event.preventDefault()
        active.click()
        void nextTick(() => {
          if (trigger?.isConnected)
            trigger.focus()
        })
      }
      break
    }
  }
}
