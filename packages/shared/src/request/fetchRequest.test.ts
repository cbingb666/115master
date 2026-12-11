// @vitest-environment node

import { afterEach, expect, it, vi } from 'vitest'
import { InfraError } from '../error/InfraError.ts'
import { FetchRequest } from './fetchRequest.ts'

const url = 'https://example.com/files'

afterEach(() => vi.unstubAllGlobals())

it.each(['application/json', 'application/x-www-form-urlencoded', 'multipart/form-data'])('sends a decodable %s body', async (type) => {
  const send = vi.fn<typeof fetch>().mockResolvedValue(new Response())
  vi.stubGlobal('fetch', send)
  const data = { name: '文件 + A&B' }
  const headers = { 'Content-Type': type, 'X-Example': 'example' }
  await new FetchRequest().post(url, { data, headers })

  const request = new Request(...send.mock.calls[0])
  expect(request.headers.get('X-Example')).toBe('example')
  expect(headers['Content-Type']).toBe(type)
  expect(request.headers.get('Content-Type')).toContain(type)
  if (type === 'application/json')
    expect(await request.json()).toEqual(data)
  else
    expect((await request.formData()).get('name')).toBe(data.name)
})

it('keeps the final query and original cause on retryable network errors', async () => {
  const cause = new TypeError('offline')
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(cause))
  const result = new FetchRequest().get(`${url}?page=2`, { params: { q: 'A & B', empty: null } })

  await expect(result).rejects.toBeInstanceOf(InfraError)
  await expect(result).rejects.toMatchObject({ url: `${url}?page=2&q=A+%26+B`, retryable: true, cause })
})
