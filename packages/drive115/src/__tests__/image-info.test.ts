import type { IRequest } from '@115master/shared'
import { expect, it, vi } from 'vitest'
import { ImageApiClient } from '../clients/image/client.ts'
import { Crypto115 } from '../core/crypto.ts'

it('reads image URLs with a cancellable request', async () => {
  const get = vi.fn().mockResolvedValue(new Response(JSON.stringify({ state: true, data: { source_url: 'https://example.com/photo.jpg' } })))
  const request: IRequest = { get, post: vi.fn(), request: vi.fn() }
  const client = new ImageApiClient({ fetchRequest: request, proApiRequest: request, crypto115: new Crypto115() })
  const signal = new AbortController().signal
  const params = { pickcode: 'example' }
  expect(await client.getFilesImage(params, signal)).toMatchObject({ state: true, data: { source_url: 'https://example.com/photo.jpg' } })
  expect(get).toHaveBeenCalledWith('https://webapi.115.com/files/image', { params, signal })
})
