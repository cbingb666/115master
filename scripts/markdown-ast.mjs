const BLOCK_HTML_START_RE = /^ {0,3}<(?:\/?[a-z][a-z0-9-]*(?:\s|\/?>|$)|!--|\?|![a-z]|!\[cdata\[)/i
const SETEXT_UNDERLINE_RE = /^ {0,3}(=+|-+)[ \t]*$/
const THEMATIC_BREAK_RE = /^ {0,3}(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})$/
const FENCE_RE = /^ {0,3}(`{3,}|~{3,})/
const CLOSING_FENCE_RE = /^ {0,3}(`{3,}|~{3,})[ \t]*$/
const DEFINITION_RE = /^ {0,3}\[([^\]\n]+)\]:[ \t]*(?:<([^>\n]*)>|(\S+))(?:[ \t]+(?:"[^"]*"|'[^']*'|\([^)]*\)))?[ \t]*$/
const INLINE_HTML_RE = /^<(?:!--[\s\S]*?--|[!?][^>]*|\/[a-z][a-z0-9-]*\s*|[a-z][a-z0-9-]*(?:\s[^<>]*?)?\/?)>/i
const AUTOLINK_RE = /^<([a-z][a-z0-9+.-]{1,31}:[^\s<>]*)>/i

function linePosition(startLine, endLine = startLine) {
  return { start: { line: startLine }, end: { line: endLine } }
}

function normalizeIdentifier(label) {
  return label.trim().replace(/\s+/g, ' ').toLowerCase()
}

function isAsciiPunctuation(char) {
  if (typeof char !== 'string' || char.length === 0)
    return false
  const code = char.codePointAt(0) ?? 0
  return (code >= 33 && code <= 47)
    || (code >= 58 && code <= 64)
    || (code >= 91 && code <= 96)
    || (code >= 123 && code <= 126)
}

function indentOf(text) {
  return text.match(/^ */)[0].length
}

function matchAtxHeading(text) {
  const match = text.match(/^ {0,3}(#{1,6})(?:[ \t]+|$)/)
  if (!match)
    return null
  const depth = match[1].length
  const content = text.slice(match[0].length).trimEnd().replace(/[ \t]+#+$/, '')
  return { depth, content }
}

function matchListMarker(text) {
  const match = text.match(/^( {0,3})(?:([-+*])|(\d{1,9})([.)]))(?:[ \t]+|$)/)
  if (!match)
    return null
  const [, spaces, bullet, digits, orderedDelimiter] = match
  const indent = spaces.length
  const markerLength = bullet ? 1 : digits.length + 1
  const separatorLength = match[0].length - indent - markerLength
  const gap = separatorLength > 0 ? Math.min(separatorLength, 4) : 1
  return {
    indent,
    ordered: !bullet,
    markerKey: bullet ?? orderedDelimiter,
    markerLength,
    content: text.slice(match[0].length),
    contentIndent: indent + markerLength + gap,
  }
}

function isParagraphInterrupt(lines, index) {
  const { text } = lines[index]
  if (FENCE_RE.test(text))
    return true
  if (matchAtxHeading(text))
    return true
  if (THEMATIC_BREAK_RE.test(text))
    return true
  if (BLOCK_HTML_START_RE.test(text))
    return true
  if (DEFINITION_RE.test(text))
    return true
  if (/^ {0,3}>/.test(text))
    return true
  return Boolean(matchListMarker(text))
}

function parseList(lines, startIndex) {
  const baseMarker = matchListMarker(lines[startIndex].text)
  const items = []
  let index = startIndex

  while (index < lines.length) {
    const marker = matchListMarker(lines[index].text)
    if (
      !marker
      || marker.indent !== baseMarker.indent
      || marker.ordered !== baseMarker.ordered
      || marker.markerKey !== baseMarker.markerKey
    ) {
      break
    }

    const itemStartLine = lines[index].line
    const itemLines = [{ text: marker.content, line: lines[index].line }]
    let cursor = index + 1
    let itemEndLine = itemStartLine
    let endedByBlankBoundary = false
    let nextListIndex = null

    while (cursor < lines.length) {
      const current = lines[cursor]
      if (current.text.trim() === '') {
        let lookahead = cursor + 1
        while (lookahead < lines.length && lines[lookahead].text.trim() === '')
          lookahead++
        if (lookahead >= lines.length) {
          cursor = lines.length
          break
        }
        const nextMarker = matchListMarker(lines[lookahead].text)
        const sameList = Boolean(
          nextMarker
          && nextMarker.indent === baseMarker.indent
          && nextMarker.ordered === baseMarker.ordered
          && nextMarker.markerKey === baseMarker.markerKey,
        )
        if (sameList) {
          nextListIndex = lookahead
          endedByBlankBoundary = true
          break
        }
        if (indentOf(lines[lookahead].text) > baseMarker.indent) {
          itemLines.push({ text: '', line: current.line })
          cursor = lookahead
          continue
        }
        nextListIndex = lookahead
        endedByBlankBoundary = true
        break
      }

      const indent = indentOf(current.text)
      const currentMarker = matchListMarker(current.text)
      const sameListMarker = Boolean(
        currentMarker
        && currentMarker.indent === baseMarker.indent
        && currentMarker.ordered === baseMarker.ordered
        && currentMarker.markerKey === baseMarker.markerKey,
      )
      if (indent <= baseMarker.indent) {
        if (sameListMarker)
          break
        if (isParagraphInterrupt(lines, cursor) || currentMarker)
          break
        itemLines.push({ text: current.text, line: current.line })
        itemEndLine = current.line
        cursor++
        continue
      }

      const strip = Math.min(indent, marker.contentIndent)
      itemLines.push({ text: current.text.slice(strip), line: current.line })
      itemEndLine = current.line
      cursor++
    }

    items.push({ lines: itemLines, startLine: itemStartLine, endLine: itemEndLine })

    if (endedByBlankBoundary) {
      if (nextListIndex === null) {
        index = cursor
        break
      }
      const followingMarker = matchListMarker(lines[nextListIndex].text)
      if (
        followingMarker
        && followingMarker.indent === baseMarker.indent
        && followingMarker.ordered === baseMarker.ordered
        && followingMarker.markerKey === baseMarker.markerKey
      ) {
        index = nextListIndex
        continue
      }
      index = nextListIndex
      break
    }

    index = cursor
    if (index >= lines.length)
      break
    const followingMarker = matchListMarker(lines[index].text)
    if (
      !followingMarker
      || followingMarker.indent !== baseMarker.indent
      || followingMarker.ordered !== baseMarker.ordered
      || followingMarker.markerKey !== baseMarker.markerKey
    ) {
      break
    }
  }

  return { items, nextIndex: index }
}

function parseBlocks(lines) {
  const nodes = []
  let index = 0

  while (index < lines.length) {
    const current = lines[index]
    if (current.text.trim() === '') {
      index++
      continue
    }

    const fenceMatch = current.text.match(FENCE_RE)
    if (fenceMatch) {
      const fence = fenceMatch[1]
      const fenceChar = fence[0]
      const fenceLength = fence.length
      const info = current.text.slice(fenceMatch[0].length).trim()
      const lang = info.split(/[ \t]+/)[0] ?? ''
      const valueLines = []
      let cursor = index + 1
      let endLine = current.line
      let closed = false

      while (cursor < lines.length) {
        const closing = lines[cursor].text.match(CLOSING_FENCE_RE)
        if (closing && closing[1][0] === fenceChar && closing[1].length >= fenceLength) {
          endLine = lines[cursor].line
          closed = true
          break
        }
        valueLines.push(lines[cursor].text)
        endLine = lines[cursor].line
        cursor++
      }

      nodes.push({
        type: 'code',
        lang,
        meta: info.slice(lang.length).trim(),
        value: valueLines.join('\n'),
        position: linePosition(current.line, endLine),
      })
      index = closed ? cursor + 1 : cursor
      continue
    }

    const headingMatch = matchAtxHeading(current.text)
    if (headingMatch) {
      nodes.push({
        type: 'heading',
        depth: headingMatch.depth,
        children: parseInline(headingMatch.content, current.line),
        position: linePosition(current.line, current.line),
      })
      index++
      continue
    }

    if (THEMATIC_BREAK_RE.test(current.text)) {
      nodes.push({ type: 'thematicBreak', position: linePosition(current.line, current.line) })
      index++
      continue
    }

    const definitionMatch = current.text.match(DEFINITION_RE)
    if (definitionMatch) {
      const label = definitionMatch[1]
      const url = definitionMatch[2] ?? definitionMatch[3] ?? ''
      nodes.push({
        type: 'definition',
        identifier: normalizeIdentifier(label),
        label,
        url,
        position: linePosition(current.line, current.line),
      })
      index++
      continue
    }

    if (BLOCK_HTML_START_RE.test(current.text)) {
      const isComment = /^ {0,3}<!--/.test(current.text)
      const valueLines = []
      let cursor = index
      let endLine = current.line
      if (isComment) {
        while (cursor < lines.length) {
          valueLines.push(lines[cursor].text)
          endLine = lines[cursor].line
          if (lines[cursor].text.includes('-->'))
            break
          cursor++
        }
        cursor++
      }
      else {
        while (cursor < lines.length && lines[cursor].text.trim() !== '') {
          valueLines.push(lines[cursor].text)
          endLine = lines[cursor].line
          cursor++
        }
      }
      nodes.push({
        type: 'html',
        value: valueLines.join('\n'),
        position: linePosition(current.line, endLine),
      })
      index = cursor
      continue
    }

    if (/^ {0,3}>/.test(current.text)) {
      const innerLines = []
      let cursor = index
      let endLine = current.line
      while (cursor < lines.length) {
        const quote = lines[cursor].text.match(/^ {0,3}> ?(.*)$/)
        if (!quote)
          break
        innerLines.push({ text: quote[1], line: lines[cursor].line })
        endLine = lines[cursor].line
        cursor++
      }
      nodes.push({
        type: 'blockquote',
        children: parseBlocks(innerLines),
        position: linePosition(current.line, endLine),
      })
      index = cursor
      continue
    }

    if (matchListMarker(current.text)) {
      const { items, nextIndex } = parseList(lines, index)
      const children = items.map(item => ({
        type: 'listItem',
        children: parseBlocks(item.lines),
        position: linePosition(item.startLine, item.endLine),
      }))
      nodes.push({
        type: 'list',
        ordered: matchListMarker(current.text).ordered,
        children,
        position: linePosition(items[0].startLine, items[items.length - 1].endLine),
      })
      index = nextIndex
      continue
    }

    const paragraphLines = []
    let cursor = index
    let setextDepth = 0
    let setextEndLine = current.line

    while (cursor < lines.length) {
      const line = lines[cursor]
      if (line.text.trim() === '')
        break
      if (cursor > index) {
        const underline = line.text.match(SETEXT_UNDERLINE_RE)
        if (underline && paragraphLines.length > 0) {
          setextDepth = underline[1][0] === '=' ? 1 : 2
          setextEndLine = line.line
          cursor++
          break
        }
        if (isParagraphInterrupt(lines, cursor))
          break
      }
      paragraphLines.push(line.text)
      cursor++
    }

    const content = paragraphLines.join('\n')
    const startLine = current.line
    if (setextDepth > 0) {
      nodes.push({
        type: 'heading',
        depth: setextDepth,
        children: parseInline(content, startLine),
        position: linePosition(startLine, setextEndLine),
      })
    }
    else {
      nodes.push({
        type: 'paragraph',
        children: parseInline(content, startLine),
        position: linePosition(startLine, lines[cursor - 1]?.line ?? startLine),
      })
    }
    index = cursor
  }

  return nodes
}

function createLineLookup(text, startLine) {
  const lineStarts = [0]
  for (let index = 0; index < text.length; index++) {
    if (text[index] === '\n')
      lineStarts.push(index + 1)
  }
  return (offset) => {
    let low = 0
    let high = lineStarts.length - 1
    while (low < high) {
      const middle = Math.ceil((low + high) / 2)
      if (lineStarts[middle] <= offset)
        low = middle
      else
        high = middle - 1
    }
    return startLine + low
  }
}

function appendText(nodes, value) {
  if (!value)
    return
  const last = nodes[nodes.length - 1]
  if (last && last.type === 'text') {
    last.value += value
    return
  }
  nodes.push({ type: 'text', value })
}

function unescapeMarkdown(value) {
  let result = ''
  for (let index = 0; index < value.length; index++) {
    if (value[index] === '\\' && isAsciiPunctuation(value[index + 1]))
      index++
    result += value[index]
  }
  return result
}

function findClosingBackticks(text, start, fence) {
  let search = start
  while (search <= text.length - fence.length) {
    const found = text.indexOf(fence, search)
    if (found === -1)
      return -1
    const beforeOk = found === 0 || text[found - 1] !== '`'
    const afterOk = found + fence.length >= text.length || text[found + fence.length] !== '`'
    if (beforeOk && afterOk)
      return found
    search = found + fence.length
  }
  return -1
}

function findClosingBracket(text, openIndex) {
  let depth = 0
  for (let index = openIndex; index < text.length; index++) {
    const char = text[index]
    if (char === '\\') {
      index++
      continue
    }
    if (char === '`') {
      let tickCount = 1
      while (text[index + tickCount] === '`')
        tickCount++
      const fence = '`'.repeat(tickCount)
      const closing = findClosingBackticks(text, index + tickCount, fence)
      if (closing !== -1) {
        index = closing + tickCount - 1
        continue
      }
      index += tickCount - 1
      continue
    }
    if (char === '[') {
      depth++
    }
    else if (char === ']') {
      depth--
      if (depth === 0)
        return index
    }
  }
  return -1
}

function parseInlineDestination(text, openParenIndex) {
  let cursor = openParenIndex + 1
  while (cursor < text.length && /\s/.test(text[cursor]))
    cursor++

  let url = ''
  if (text[cursor] === ')')
    return { url, end: cursor + 1 }

  if (text[cursor] === '<') {
    const close = text.indexOf('>', cursor + 1)
    if (close === -1)
      return null
    url = text.slice(cursor + 1, close)
    cursor = close + 1
  }
  else {
    const start = cursor
    let parenDepth = 0
    while (cursor < text.length) {
      const char = text[cursor]
      if (char === '\\') {
        cursor += 2
        continue
      }
      if (/\s/.test(char))
        break
      if (char === '(') {
        parenDepth++
        cursor++
        continue
      }
      if (char === ')') {
        if (parenDepth === 0)
          break
        parenDepth--
        cursor++
        continue
      }
      cursor++
    }
    if (parenDepth > 0)
      return null
    url = text.slice(start, cursor)
  }

  const afterUrl = cursor
  while (cursor < text.length && /\s/.test(text[cursor]))
    cursor++
  if (
    cursor > afterUrl
    && cursor < text.length
    && (text[cursor] === '"' || text[cursor] === '\'' || text[cursor] === '(')
  ) {
    const closingQuote = text[cursor] === '(' ? ')' : text[cursor]
    let titleCursor = cursor + 1
    while (titleCursor < text.length) {
      if (text[titleCursor] === '\\') {
        titleCursor += 2
        continue
      }
      if (text[titleCursor] === closingQuote)
        break
      titleCursor++
    }
    if (titleCursor >= text.length)
      return null
    cursor = titleCursor + 1
    while (cursor < text.length && /\s/.test(text[cursor]))
      cursor++
  }

  if (text[cursor] !== ')')
    return null
  return { url: unescapeMarkdown(url), end: cursor + 1 }
}

function parseBracket(text, openIndex, isImage, lineAt) {
  const closeIndex = findClosingBracket(text, openIndex)
  if (closeIndex === -1)
    return null

  const innerText = text.slice(openIndex + 1, closeIndex)
  const innerStartLine = lineAt(openIndex + 1)
  const nodeStart = isImage ? openIndex - 1 : openIndex

  if (text[closeIndex + 1] === '(') {
    const destination = parseInlineDestination(text, closeIndex + 1)
    if (!destination)
      return null
    const endLine = lineAt(destination.end - 1)
    if (isImage) {
      const children = parseInline(innerText, innerStartLine)
      const alt = toString({ type: 'root', children }, { includeHtml: false, includeImageAlt: true })
      return {
        node: {
          type: 'image',
          url: destination.url,
          alt,
          position: linePosition(lineAt(nodeStart), endLine),
        },
        end: destination.end,
      }
    }
    return {
      node: {
        type: 'link',
        url: destination.url,
        children: parseInline(innerText, innerStartLine),
        position: linePosition(lineAt(nodeStart), endLine),
      },
      end: destination.end,
    }
  }

  if (text[closeIndex + 1] === '[') {
    const referenceClose = findClosingBracket(text, closeIndex + 1)
    if (referenceClose === -1)
      return null
    const rawLabel = text.slice(closeIndex + 2, referenceClose)
    const identifier = normalizeIdentifier(rawLabel.trim() || innerText)
    const endLine = lineAt(referenceClose)
    if (isImage) {
      const children = parseInline(innerText, innerStartLine)
      const alt = toString({ type: 'root', children }, { includeHtml: false, includeImageAlt: true })
      return {
        node: {
          type: 'imageReference',
          identifier,
          label: rawLabel.trim() || innerText,
          alt,
          position: linePosition(lineAt(nodeStart), endLine),
        },
        end: referenceClose + 1,
      }
    }
    return {
      node: {
        type: 'linkReference',
        identifier,
        label: rawLabel.trim() || innerText,
        children: parseInline(innerText, innerStartLine),
        position: linePosition(lineAt(nodeStart), endLine),
      },
      end: referenceClose + 1,
    }
  }

  return null
}

function parseInline(text, startLine) {
  const nodes = []
  const lineAt = createLineLookup(text, startLine)
  let index = 0

  while (index < text.length) {
    const char = text[index]

    if (char === '\\' && index + 1 < text.length && isAsciiPunctuation(text[index + 1])) {
      appendText(nodes, text[index + 1])
      index += 2
      continue
    }

    if (char === '`') {
      let tickCount = 1
      while (text[index + tickCount] === '`')
        tickCount++
      const fence = '`'.repeat(tickCount)
      const closing = findClosingBackticks(text, index + tickCount, fence)
      if (closing === -1) {
        appendText(nodes, fence)
        index += tickCount
        continue
      }
      let value = text.slice(index + tickCount, closing).replace(/\n/g, ' ')
      if (!/^ +$/.test(value) && value.startsWith(' ') && value.endsWith(' '))
        value = value.slice(1, -1)
      nodes.push({
        type: 'inlineCode',
        value,
        position: linePosition(lineAt(index), lineAt(closing + tickCount - 1)),
      })
      index = closing + tickCount
      continue
    }

    if (char === '!' && text[index + 1] === '[') {
      const parsed = parseBracket(text, index + 1, true, lineAt)
      if (parsed) {
        nodes.push(parsed.node)
        index = parsed.end
        continue
      }
      appendText(nodes, char)
      index++
      continue
    }

    if (char === '[') {
      const parsed = parseBracket(text, index, false, lineAt)
      if (parsed) {
        nodes.push(parsed.node)
        index = parsed.end
        continue
      }
      appendText(nodes, char)
      index++
      continue
    }

    if (char === '<') {
      const rest = text.slice(index)
      const autolink = rest.match(AUTOLINK_RE)
      if (autolink) {
        nodes.push({
          type: 'link',
          url: autolink[1],
          children: [{ type: 'text', value: autolink[1] }],
          position: linePosition(lineAt(index), lineAt(index + autolink[0].length - 1)),
        })
        index += autolink[0].length
        continue
      }
      const html = rest.match(INLINE_HTML_RE)
      if (html) {
        nodes.push({
          type: 'html',
          value: html[0],
          position: linePosition(lineAt(index), lineAt(index + html[0].length - 1)),
        })
        index += html[0].length
        continue
      }
      appendText(nodes, char)
      index++
      continue
    }

    if (char === '*' || char === '_') {
      let runLength = 1
      while (text[index + runLength] === char)
        runLength++
      const delimiterLength = runLength >= 2 ? 2 : 1
      const delimiter = char.repeat(delimiterLength)
      const nextChar = text[index + delimiterLength]
      const intraword = char === '_'
        && index > 0
        && /\w/.test(text[index - 1])
        && nextChar !== undefined
        && /\w/.test(nextChar)

      if (nextChar !== undefined && !/\s/.test(nextChar) && !intraword) {
        let search = index + delimiterLength
        let closing = -1
        while (search <= text.length - delimiterLength) {
          const found = text.indexOf(delimiter, search)
          if (found === -1)
            break
          if (text[found - 1] === '\\') {
            search = found + 1
            continue
          }
          const closingNext = text[found + delimiterLength]
          const validBoundary = found > index + delimiterLength
            && !/\s/.test(text[found - 1])
            && !(char === '_' && closingNext !== undefined && /\w/.test(closingNext) && /\w/.test(text[found - 1]))
          if (validBoundary) {
            closing = found
            break
          }
          search = found + delimiterLength
        }

        if (closing !== -1) {
          nodes.push({
            type: delimiterLength === 2 ? 'strong' : 'emphasis',
            children: parseInline(text.slice(index + delimiterLength, closing), lineAt(index + delimiterLength)),
            position: linePosition(lineAt(index), lineAt(closing + delimiterLength - 1)),
          })
          index = closing + delimiterLength
          continue
        }
      }

      appendText(nodes, delimiter)
      index += delimiterLength
      continue
    }

    let textEnd = index + 1
    while (textEnd < text.length && !'\\`![<*_'.includes(text[textEnd]))
      textEnd++
    appendText(nodes, text.slice(index, textEnd))
    index = textEnd
  }

  return nodes
}

export function fromMarkdown(markdown) {
  const rawLines = String(markdown ?? '').split('\n')
  const lines = rawLines.map((text, index) => ({ text, line: index + 1 }))
  return {
    type: 'root',
    children: parseBlocks(lines),
    position: { start: { line: 1 }, end: { line: rawLines.length } },
  }
}

export function toString(node, options = {}) {
  const { includeHtml = true, includeImageAlt = true } = options
  if (!node || typeof node !== 'object')
    return ''
  if (node.type === 'text' || node.type === 'inlineCode' || node.type === 'code')
    return node.value ?? ''
  if (node.type === 'html')
    return includeHtml ? (node.value ?? '') : ''
  if (node.type === 'image' || node.type === 'imageReference')
    return includeImageAlt ? (node.alt ?? '') : ''
  if (Array.isArray(node.children))
    return node.children.map(child => toString(child, { includeHtml, includeImageAlt })).join('')
  return ''
}
