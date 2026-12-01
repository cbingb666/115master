export enum Events {
  ERROR = 'ERROR',
  INFO = 'INFO',
  DATA = 'DATA',
  DEMUX_DATA = 'DEMUX_DATA',
  DONE = 'DONE',
}

export interface PushOptions {
  done?: boolean
  stubTime?: number
  offsetPos?: number
}

export interface DemuxOptions {
  debug?: boolean
  decodeCodec?: boolean
  config?: PushOptions
}

type Listener<Args extends unknown[] = any[]> = ((...args: Args) => void) & { listener?: Listener }
type Subscriptions = { callback: Listener, original: Listener }[] & { warned?: boolean }
let defaultMaxListeners = 10

interface Destination {
  push: (data: never) => void
  reset: () => void
  flush: (source?: unknown) => void
}

export class DemuxEvents {
  _maxListeners?: number
  private readonly subscriptions = new Map<string, Subscriptions>()

  static get defaultMaxListeners() {
    return defaultMaxListeners
  }

  static set defaultMaxListeners(limit: number) {
    if (typeof limit !== 'number' || !(limit >= 0))
      throw new TypeError('Expected a non-negative listener limit')
    defaultMaxListeners = limit
  }

  static listenerCount(emitter: DemuxEvents, event: string) {
    return emitter.listenerCount(event)
  }

  on<Args extends unknown[]>(event: string, callback: Listener<Args>) {
    return this.subscribe(event, callback, callback)
  }

  once<Args extends unknown[]>(event: string, callback: Listener<Args>) {
    let fired = false
    const wrapper: Listener<Args> = (...args) => {
      if (fired)
        return
      fired = true
      this.off(event, wrapper)
      callback.apply(this, args)
    }
    wrapper.listener = callback
    return this.subscribe(event, wrapper, callback)
  }

  off(event: string, callback: Listener) {
    if (typeof callback !== 'function')
      throw new TypeError('Expected an event listener')
    const listeners = this.subscriptions.get(event)
    if (listeners) {
      for (let index = listeners.length - 1; index >= 0; index--) {
        if (listeners[index].original === callback || listeners[index].callback === callback) {
          const [entry] = listeners.splice(index, 1)
          if (!listeners.length)
            this.subscriptions.delete(event)
          if (listeners.length === 1)
            listeners.warned = false
          this.emit('off', event, entry.original)
          break
        }
      }
    }
    return this
  }

  emit(event: string, ...args: unknown[]) {
    const listeners = this.subscriptions.get(event)
    if (!listeners?.length) {
      if (event === 'error')
        throw args[0] instanceof Error ? args[0] : new Error(String(args[0]))
      return false
    }
    if (listeners.length === 1) {
      Reflect.apply(listeners[0].callback, this, args)
    }
    else {
      for (const { callback } of listeners.slice()) {
        try {
          Reflect.apply(callback, this, args)
        }
        catch (error) {
          console.error(error)
        }
      }
    }
    return true
  }

  listeners(event: string) {
    return this.subscriptions.get(event)?.map(entry => entry.original) ?? []
  }

  rawListeners(event: string) {
    return this.subscriptions.get(event)?.map(entry => entry.callback) ?? []
  }

  listenerCount(event: string) {
    return this.subscriptions.get(event)?.length ?? 0
  }

  removeAllListeners(event?: string) {
    if (this.subscriptions.has('off')) {
      const events = event === undefined ? [...this.subscriptions.keys()].filter(key => key !== 'off').concat('off') : [event]
      for (const key of events) {
        for (const listener of this.rawListeners(key).reverse())
          this.off(key, listener)
      }
    }
    else if (event === undefined) {
      this.subscriptions.clear()
    }
    else {
      this.subscriptions.delete(event)
    }
    return this
  }

  pipe<T extends Destination>(destination: T): T {
    this.on('data', (value: never) => destination.push(value))
    this.on('done', source => destination.flush(source))
    this.on('reset', () => destination.reset())
    return destination
  }

  unpipe() {
    return this.removeAllListeners('data').removeAllListeners('done').removeAllListeners('reset')
  }

  push(data: unknown) {
    this.emit('data', data)
  }

  flush(source?: unknown) {
    this.emit('done', source)
  }

  reset() {
    this.emit('reset')
  }

  destroy() {
    this.unpipe()
  }

  private subscribe(event: string, callback: Listener, original: Listener) {
    if (typeof callback !== 'function')
      throw new TypeError('Expected an event listener')
    this.emit('newListener', event, original)
    const listeners = this.subscriptions.get(event) ?? []
    listeners.push({ callback, original })
    this.subscriptions.set(event, listeners)
    const limit = this._maxListeners ?? defaultMaxListeners
    if (listeners.length > 1 && limit > 0 && listeners.length > limit && !listeners.warned) {
      listeners.warned = true
      console.warn('MaxListenersExceededWarning: %d listeners for %s', listeners.length, event)
    }
    return this
  }
}
