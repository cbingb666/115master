const values = new Map<string, unknown>()
const listeners = new Map<number, { name: string, callback: (name: string, previous: unknown, next: unknown, remote: boolean) => void }>()
let nextId = 0

export function GM_getValue<T>(name: string, fallback?: T): T | undefined {
  return values.has(name) ? structuredClone(values.get(name)) as T : fallback
}

export function GM_setValue(name: string, value: unknown) {
  const previous = values.get(name)
  values.set(name, structuredClone(value))
  for (const listener of listeners.values()) {
    if (listener.name === name)
      listener.callback(name, previous, value, false)
  }
}

export function GM_addValueChangeListener(name: string, callback: (name: string, previous: unknown, next: unknown, remote: boolean) => void) {
  const id = ++nextId
  listeners.set(id, { name, callback })
  return id
}

export function GM_removeValueChangeListener(id: number) {
  listeners.delete(id)
}
