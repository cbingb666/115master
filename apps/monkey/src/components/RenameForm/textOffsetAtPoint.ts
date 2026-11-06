/** Hit-test the wrapped mirror without replacing the textarea's normal input behavior. */
export function textOffsetAtPoint(element: HTMLElement, x: number, y: number, length: number) {
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT)
  const range = document.createRange()
  let offset = 0
  let closest = 0
  let lineDistance = Number.POSITIVE_INFINITY
  let distance = Number.POSITIVE_INFINITY
  let node = walker.nextNode()
  while (node) {
    const text = node.textContent ?? ''
    let index = 0
    for (const character of text) {
      range.setStart(node, index)
      range.setEnd(node, index + character.length)
      for (const rect of range.getClientRects()) {
        const vertical = Math.max(rect.top - y, y - rect.bottom, 0)
        for (const [edge, position] of [[rect.left, index], [rect.right, index + character.length]]) {
          const horizontal = Math.abs(edge - x)
          if (vertical < lineDistance || (vertical === lineDistance && horizontal < distance)) {
            lineDistance = vertical
            distance = horizontal
            closest = offset + position
          }
        }
      }
      index += character.length
    }
    offset += text.length
    node = walker.nextNode()
  }
  return Math.min(closest, length)
}
