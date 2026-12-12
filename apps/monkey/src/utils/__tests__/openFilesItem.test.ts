// @vitest-environment jsdom
import type { Share } from '@115master/drive115'
import { expect, it, vi } from 'vitest'
import { openFilesItem } from '../openFilesItem'

it('通过文件打开入口处理压缩包，文件夹仍按目录导航', async () => {
  const events: string[] = []
  const context = {
    router: { push: (to: string) => { events.push(to) } },
    alert: () => { events.push('unsupported') },
    onExtract: (item: Share.Entity.FilesItem) => { events.push(`extract:${item.pc}`) },
  }
  const archive = { fc: 1, ico: 'ZIP', n: '资料.ZIP', pc: 'pick', iv: 0, u: '' } as Share.Entity.FilesItem
  await openFilesItem(archive, context)
  await openFilesItem({ ...archive, fc: 0, cid: '20' } as Share.Entity.FilesItem, context)
  expect(events).toEqual(['extract:pick', '/drive/20'])
})

it.each(['srt', 'VTT', 'ass', 'ssa'])('通过文件打开入口预览 %s 字幕，保留当前目录', async (format) => {
  const item = { fc: 1, ico: format, n: `字幕.${format}`, pc: 'subtitle', iv: 0, u: '' } as Share.Entity.FilesItem
  const context = {
    router: { push: vi.fn() },
    alert: vi.fn(),
    onSubtitlePreview: vi.fn(),
  }

  await openFilesItem(item, context)

  expect(context.onSubtitlePreview).toHaveBeenCalledWith(item)
  expect(context.router.push).not.toHaveBeenCalled()
  expect(context.alert).not.toHaveBeenCalled()
})

it('没有字幕预览宿主时不将字幕传给图片预览', async () => {
  const context = {
    router: { push: vi.fn() },
    alert: vi.fn(),
    onPreview: vi.fn(),
  }
  const item = { fc: 1, ico: 'srt', n: '字幕.srt', pc: 'subtitle', iv: 0, u: '' } as Share.Entity.FilesItem

  await openFilesItem(item, context)

  expect(context.onPreview).not.toHaveBeenCalled()
  expect(context.alert).toHaveBeenCalledWith(expect.objectContaining({ content: '暂不支持打开该文件类型' }))
})

it('按扩展名打开 NFO 预览，且同名目录仍导航', async () => {
  const item = { fc: 1, ico: 'txt', n: '灯塔来信.NFO', pc: 'example', iv: 0, u: '' } as Share.Entity.FilesItem
  const context = {
    router: { push: vi.fn() },
    alert: vi.fn(),
    onNfoPreview: vi.fn(),
  }

  await openFilesItem(item, context)
  expect(context.onNfoPreview).toHaveBeenCalledExactlyOnceWith(item)
  expect(context.router.push).not.toHaveBeenCalled()
  expect(context.alert).not.toHaveBeenCalled()

  await openFilesItem({ ...item, fc: 0, cid: '20', ico: 'folder' } as Share.Entity.FilesItem, context)
  expect(context.onNfoPreview).toHaveBeenCalledOnce()
  expect(context.router.push).toHaveBeenCalledExactlyOnceWith('/drive/20')
})
