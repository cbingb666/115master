import { expect, it, vi } from 'vitest'
import { Logger } from './logger.ts'

it('propagates silent mode and namespaces to child loggers', () => {
  const info = vi.spyOn(console, 'info').mockImplementation(() => {})
  try {
    const parent = new Logger('App')
    parent.enableSilentMode()
    const child = parent.sub('Files')

    child.info('loaded')

    expect(info).not.toHaveBeenCalled()
    expect(child.getStructuredLogs()).toEqual([
      expect.objectContaining({ names: 'App > Files', messages: ['loaded'] }),
    ])
    parent.clearLogs()
    expect(child.getLogCount()).toBe(0)
  }
  finally {
    info.mockRestore()
  }
})
