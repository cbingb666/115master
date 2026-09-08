// @vitest-environment jsdom
import type { Share } from '@115master/drive115'
import { expect, it } from 'vitest'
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
