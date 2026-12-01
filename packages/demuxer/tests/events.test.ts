import { afterEach, expect, it, vi } from 'vitest'
import { FLVDemux, MP4Demux, TSDemux } from '../src/index.js'

afterEach(() => {
  MP4Demux.defaultMaxListeners = 10
  vi.restoreAllMocks()
})

it('limits listeners across demuxer types and resets the warning after removal', () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  MP4Demux.defaultMaxListeners = 1
  expect(FLVDemux.defaultMaxListeners).toBe(1)
  expect(() => {
    TSDemux.defaultMaxListeners = -1
  }).toThrow(TypeError)
  const demux = new MP4Demux()
  const callback = vi.fn()
  demux.on('frames', callback).on('frames', callback).once('frames', callback)
  expect(warn).toHaveBeenCalledTimes(1)
  expect(demux.listeners('frames')).toEqual([callback, callback, callback])
  expect(demux.rawListeners('frames')[2].listener).toBe(callback)
  demux.emit('frames', 12)
  expect(callback).toHaveBeenCalledTimes(3)
  demux.off('frames', callback).on('frames', callback)
  expect(warn).toHaveBeenCalledTimes(2)
})

it('continues dispatch after a listener throws when other subscribers are present', () => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => {})
  const demux = new TSDemux()
  const failure = new Error('observer failed')
  demux.on('reading', () => {
    throw failure
  })
  expect(() => demux.emit('reading')).toThrow(failure)
  const listener = vi.fn()
  demux.on('reading', listener)
  expect(demux.emit('reading', 2)).toBe(true)
  expect(log).toHaveBeenCalledWith(failure)
  expect(listener).toHaveBeenCalledWith(2)
})
