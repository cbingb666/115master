import type { HtmlDocumentParser, XmlDocumentParser } from '@115master/movie-source'
import { DOMParser as LinkedomDOMParser } from 'linkedom'

const PARSER_ERROR_XML = '<parsererror>Malformed XML document</parsererror>'
const EMPTY_HTML = '<!doctype html><html><body></body></html>'
const XML_TAG_NAME_RE = /^[^\s/><"'=]+/

function isWellFormedXml(raw: string): boolean {
  const input = raw.trim()
  if (!input.startsWith('<'))
    return false

  const stack: string[] = []
  let rootCount = 0
  let i = 0
  const len = input.length

  while (i < len) {
    const lt = input.indexOf('<', i)
    if (lt < 0)
      break

    if (input.startsWith('<!--', lt)) {
      const end = input.indexOf('-->', lt + 4)
      if (end < 0)
        return false
      i = end + 3
      continue
    }

    if (input.startsWith('<![CDATA[', lt)) {
      const end = input.indexOf(']]>', lt + 9)
      if (end < 0)
        return false
      i = end + 3
      continue
    }

    if (input.startsWith('<?', lt)) {
      const end = input.indexOf('?>', lt + 2)
      if (end < 0)
        return false
      i = end + 2
      continue
    }

    if (input.startsWith('<!', lt)) {
      const end = input.indexOf('>', lt + 2)
      if (end < 0)
        return false
      i = end + 1
      continue
    }

    if (input.startsWith('</', lt)) {
      const end = input.indexOf('>', lt + 2)
      if (end < 0)
        return false
      const closeName = input.slice(lt + 2, end).trim()
      if (!closeName || stack.length === 0 || stack[stack.length - 1] !== closeName)
        return false
      stack.pop()
      if (stack.length === 0)
        rootCount += 1
      i = end + 1
      continue
    }

    const nameMatch = XML_TAG_NAME_RE.exec(input.slice(lt + 1))
    if (!nameMatch)
      return false
    const tagName = nameMatch[0]!

    if (stack.length === 0 && rootCount > 0)
      return false

    let cursor = lt + 1 + tagName.length
    let quote: '"' | '\'' | null = null
    let closedAt = -1
    while (cursor < len) {
      const ch = input[cursor]!
      if (quote) {
        if (ch === quote)
          quote = null
      }
      else if (ch === '"' || ch === '\'') {
        quote = ch
      }
      else if (ch === '>') {
        closedAt = cursor
        break
      }
      else if (ch === '<') {
        return false
      }
      cursor += 1
    }

    if (closedAt < 0 || quote !== null)
      return false

    let prev = closedAt - 1
    while (prev > lt && /\s/.test(input[prev]!))
      prev -= 1
    const selfClosing = input[prev] === '/'

    if (selfClosing) {
      if (stack.length === 0)
        rootCount += 1
    }
    else {
      stack.push(tagName)
    }

    i = closedAt + 1
  }

  return stack.length === 0 && rootCount === 1
}

function createParserErrorDocument(parser: LinkedomDOMParser): Document {
  return parser.parseFromString(PARSER_ERROR_XML, 'text/xml') as unknown as Document
}

/**
 * 创建面向 Node 环境的 HTML 解析器，基于 `linkedom`，不依赖全局 `DOMParser`、`window` 或 `document`。
 */
export function createNodeHtmlParser(): HtmlDocumentParser {
  const parser = new LinkedomDOMParser()
  return (html: string): Document => {
    const source = html.trim() ? html : EMPTY_HTML
    return parser.parseFromString(source, 'text/html') as unknown as Document
  }
}

/**
 * 创建面向 Node 环境的 XML 解析器，基于 `linkedom`，在畸形 XML 时返回带 `<parsererror>` 的文档，
 * 可直接注入 `@115master/movie-source` 的 `parseNfo`、`decodeNfoDocument` 与 `createScraperEngine`。
 */
export function createNodeXmlParser(): XmlDocumentParser {
  const parser = new LinkedomDOMParser()
  return (raw: string): Document => {
    const normalized = raw.charCodeAt(0) === 0xFEFF ? raw.slice(1) : raw
    if (!isWellFormedXml(normalized))
      return createParserErrorDocument(parser)
    const doc = parser.parseFromString(normalized, 'text/xml') as unknown as Document
    if (!doc.documentElement)
      return createParserErrorDocument(parser)
    return doc
  }
}
