import type { IRequest } from '@115master/shared'
import { describe, expect, it, vi } from 'vitest'
import { Crypto115 } from '../core/crypto.ts'
import { Drive115 } from '../drive115.ts'

function jsonResponse(data: unknown) {
  return Promise.resolve(new Response(JSON.stringify(data)))
}

function createDrive(get = vi.fn(), post = vi.fn()) {
  const request: IRequest = { get, post, request: vi.fn() }
  return {
    drive: new Drive115({
      fetchRequest: request,
      proApiRequest: request,
      crypto115: new Crypto115(),
    }),
    get,
    post,
  }
}

describe('shortcut entry', () => {
  it('returns shortcut folders with the default page', async () => {
    const { drive, get } = createDrive(
      vi.fn().mockImplementation(() => jsonResponse({
        state: true,
        error: '',
        errno: '',
        data: {
          list: [
            {
              file_name: '常用目录',
              file_id: 'folder-1',
              sort: '1234.5',
            },
          ],
        },
      })),
    )

    const res = await drive.file.getShortcuts()

    expect(res.state).toBe(true)
    expect(res.data.list).toEqual([
      {
        file_name: '常用目录',
        file_id: 'folder-1',
        sort: '1234.5',
      },
    ])
    expect(get).toHaveBeenCalledWith(
      expect.stringContaining('/category/shortcut'),
      { params: { offset: 0, limit: 115 } },
    )
  })

  it('requests a specific shortcut page', async () => {
    const { drive, get } = createDrive(
      vi.fn().mockImplementation(() => jsonResponse({
        state: true,
        data: { list: [] },
      })),
    )

    await drive.file.getShortcuts({ offset: 2, limit: 10 })

    expect(get).toHaveBeenCalledWith(
      expect.stringContaining('/category/shortcut'),
      { params: { offset: 2, limit: 10 } },
    )
  })

  it.each([
    { file_id: 'folder-1,folder-2', op: 'add' as const },
    { file_id: 'folder-1', op: 'delete' as const },
  ])('sets shortcut folders with op=$op', async (params) => {
    const { drive, post } = createDrive(
      undefined,
      vi.fn().mockImplementation(() => jsonResponse({
        state: true,
        error: '',
        errno: '',
      })),
    )

    const res = await drive.file.setShortcuts(params)

    expect(res).toMatchObject({ state: true, code: 0, message: '', errno: '' })
    expect(post).toHaveBeenCalledWith(
      expect.stringContaining('/category/shortcut'),
      { data: params },
    )
  })

  it('sorts a shortcut folder with its new sort value', async () => {
    const { drive, post } = createDrive(
      undefined,
      vi.fn().mockImplementation(() => jsonResponse({
        state: true,
        error: '',
        errno: '',
      })),
    )

    const res = await drive.file.sortShortcut({
      file_id: 'folder-1',
      sort: 1234.25,
    })

    expect(res).toMatchObject({ state: true, code: 0, message: '', errno: '' })
    expect(post).toHaveBeenCalledWith(
      expect.stringContaining('/category/shortcut'),
      {
        data: {
          file_id: 'folder-1',
          op: 'sort',
          sort: 1234.25,
        },
      },
    )
  })

  it('moves a shortcut folder to the top', async () => {
    const { drive, post } = createDrive(
      undefined,
      vi.fn().mockImplementation(() => jsonResponse({
        state: true,
        error: '',
        errno: '',
      })),
    )

    const res = await drive.file.topShortcut({ file_id: 'folder-1' })

    expect(res).toMatchObject({ state: true, code: 0, message: '', errno: '' })
    expect(post).toHaveBeenCalledWith(
      expect.stringContaining('/category/shortcut'),
      {
        data: {
          file_id: 'folder-1',
          op: 'top',
        },
      },
    )
  })
})
