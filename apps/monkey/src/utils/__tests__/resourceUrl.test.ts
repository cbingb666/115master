import { describe, expect, it } from 'vitest'
import { parseResourceUrl } from '../resourceUrl'

const origin = 'http://localhost:5261'

describe('资源 URL 边界', () => {
  it.each([
    'http://example.com/resource',
    'https://example.com/resource',
    'http://localhost:5261/resource',
    'blob:http://localhost:5261/local-resource',
  ])('允许 HTTP(S) 和严格同源 Blob：%s', (value) => {
    expect(parseResourceUrl(value, origin).href).toBe(value)
  })

  it.each([
    '/relative/resource',
    'invalid resource URL',
  ])('拒绝非法 URL 语法：%s', (value) => {
    expect(() => parseResourceUrl(value, origin)).toThrow(TypeError)
  })

  it.each([
    'javascript:alert(1)',
    'data:text/plain,resource',
    'file:///resource',
    'blob:https://example.com/foreign-resource',
    'blob:http://localhost:5262/different-port',
    'blob:https://localhost:5261/different-protocol',
    'blob:null/opaque-resource',
  ])('拒绝不支持的协议和非同源 Blob：%s', (value) => {
    expect(() => parseResourceUrl(value, origin)).toThrow('资源链接无效')
  })

  it('无浏览器 location 时仍允许 HTTP(S)，并拒绝无法确认来源的 Blob', () => {
    expect(parseResourceUrl('https://example.com/resource').href).toBe('https://example.com/resource')
    expect(() => parseResourceUrl('blob:http://localhost:5261/local-resource')).toThrow('资源链接无效')
    expect(() => parseResourceUrl('blob:null/opaque-resource', 'null')).toThrow('资源链接无效')
  })
})
