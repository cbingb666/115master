import type { VNode } from 'vue'
import { createRenderer } from 'vue'

export interface MockNode {
  type: string
  props: Record<string, unknown>
  children: (MockNode | string)[]
  parent?: MockNode
  focus?: (options?: FocusOptions) => void
}

export function createNodeRenderer() {
  const { render } = createRenderer<MockNode | string, MockNode>({
    patchProp(el, key, _prevValue, nextValue) {
      if (typeof el === 'string')
        return
      if (nextValue === undefined || nextValue === null)
        delete el.props[key]
      else
        el.props[key] = nextValue
    },
    insert(child, parent, anchor) {
      if (typeof child !== 'string')
        child.parent = parent
      const index = anchor ? parent.children.indexOf(anchor) : -1
      if (index >= 0)
        parent.children.splice(index, 0, child)
      else
        parent.children.push(child)
    },
    remove(child) {
      if (typeof child === 'string' || !child.parent)
        return
      const index = child.parent.children.indexOf(child)
      if (index >= 0)
        child.parent.children.splice(index, 1)
    },
    createElement: type => ({ type, props: {}, children: [] }),
    createText: text => text,
    createComment: () => '',
    setText() {},
    setElementText(el, text) {
      el.children = [text]
    },
    parentNode: node => (typeof node === 'string' ? null : node.parent ?? null),
    nextSibling(node) {
      if (typeof node === 'string' || !node.parent)
        return null
      const index = node.parent.children.indexOf(node)
      return index >= 0 ? node.parent.children[index + 1] ?? null : null
    },
  })

  return {
    mount(vnode: VNode) {
      const root: MockNode = { type: 'root', props: {}, children: [] }
      render(vnode, root)
      return {
        root,
        unmount: () => render(null, root),
      }
    },
  }
}

export function findAll(node: MockNode, predicate: (item: MockNode) => boolean): MockNode[] {
  const result: MockNode[] = []
  if (predicate(node))
    result.push(node)
  for (const child of node.children) {
    if (typeof child !== 'string')
      result.push(...findAll(child, predicate))
  }
  return result
}
