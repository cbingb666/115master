import type { SelectOption } from '@115master/ui'
import { SegmentedControl, Select, Switch } from '@115master/ui'
import { describe, expect, it, vi } from 'vitest'
import { createRenderer, defineComponent, h, nextTick, ref } from 'vue'
import { renderToString } from 'vue/server-renderer'

interface MockNode {
  type: string
  props: Record<string, unknown>
  children: (MockNode | string)[]
  parent?: MockNode
}

function createNodeRenderer() {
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
    mount(vnode: ReturnType<typeof h>) {
      const root: MockNode = { type: 'root', props: {}, children: [] }
      render(vnode, root)
      return {
        root,
        unmount: () => render(null, root),
      }
    },
  }
}

function findAll(node: MockNode, predicate: (item: MockNode) => boolean): MockNode[] {
  const result: MockNode[] = []
  if (predicate(node))
    result.push(node)
  for (const child of node.children) {
    if (typeof child !== 'string')
      result.push(...findAll(child, predicate))
  }
  return result
}

describe('form controls (node runtime)', () => {
  it('imports form controls without browser globals', () => {
    expect(typeof globalThis.window).toBe('undefined')
    expect(typeof globalThis.document).toBe('undefined')
    expect(Switch).toBeDefined()
    expect(SegmentedControl).toBeDefined()
    expect(Select).toBeDefined()
  })

  it('renders Switch with role="switch", toggle classes, and forwarded attributes', async () => {
    const html = await renderToString(h(Switch, {
      'id': 'autoplay',
      'size': 'sm',
      'modelValue': true,
      'aria-describedby': 'autoplay-help',
      'aria-busy': 'true',
      'class': 'custom-switch',
    }))

    expect(html).toContain('<input')
    expect(html).toContain('type="checkbox"')
    expect(html).toContain('role="switch"')
    expect(html).toContain('id="autoplay"')
    expect(html).toContain('aria-describedby="autoplay-help"')
    expect(html).toContain('aria-busy="true"')
    expect(html).toContain('aria-checked="true"')
    expect(html).toContain('checked')
    expect(html).toContain('toggle toggle-primary shrink-0 toggle-sm custom-switch')
  })

  it('supports controlled and uncontrolled Switch change updates', async () => {
    const renderer = createNodeRenderer()
    const controlled = ref(false)
    const onNativeChange = vi.fn()
    const mounted = renderer.mount(h(defineComponent({
      setup: () => () => h(Switch, {
        'modelValue': controlled.value,
        'onUpdate:modelValue': (value: boolean) => { controlled.value = value },
        'onChange': onNativeChange,
      }),
    })))

    const input = findAll(mounted.root, node => node.type === 'input')[0]!
    expect(input.props.role).toBe('switch')
    expect(input.props['aria-checked']).toBe('false')

    const change = input.props.onChange as (event: { target: { checked: boolean } }) => void
    change({ target: { checked: true } })
    await nextTick()

    expect(controlled.value).toBe(true)
    expect(onNativeChange).toHaveBeenCalledTimes(1)
    expect(input.props['aria-checked']).toBe('true')
    mounted.unmount()

    const uncontrolled = renderer.mount(h(Switch, { checked: true }))
    const uncontrolledInput = findAll(uncontrolled.root, node => node.type === 'input')[0]!
    expect(uncontrolledInput.props['aria-checked']).toBe('true')
    ;(uncontrolledInput.props.onChange as (event: { target: { checked: boolean } }) => void)({
      target: { checked: false },
    })
    await nextTick()
    expect(uncontrolledInput.props['aria-checked']).toBe('false')
    uncontrolled.unmount()
  })

  it('renders SegmentedControl with radiogroup, shared radio name, and narrowed updates', async () => {
    const options = [
      { value: 'list', label: '列表', icon: 'list-icon' },
      { value: 'card', label: '卡片', icon: 'grid-icon', disabled: true },
      { value: 'compact', label: '紧凑', icon: 'compact-icon' },
    ] as const

    const html = await renderToString(h(SegmentedControl, {
      'options': options,
      'modelValue': 'list',
      'size': 'sm',
      'aria-label': '视图布局',
    }, {
      option: ({ option, checked }: { option: typeof options[number], checked: boolean }) =>
        h('span', { 'data-icon': option.icon, 'data-checked': String(checked) }, option.label),
    }))

    expect(html).toContain('role="radiogroup"')
    expect(html).toContain('aria-label="视图布局"')
    expect(html).toContain('ui-segmented ui-segmented-sm')
    expect(html).toContain('data-icon="list-icon"')
    expect(html).toContain('data-checked="true"')

    const names = [...html.matchAll(/<input[^>]*type="radio"[^>]*name="([^"]+)"/g)].map(match => match[1])
    expect(names).toHaveLength(3)
    expect(new Set(names).size).toBe(1)

    type ViewOption = typeof options[number]
    type ViewValue = ViewOption['value']
    const selected = ref<ViewValue>('list')
    const renderer = createNodeRenderer()
    const mounted = renderer.mount(h(defineComponent({
      setup: () => () => h(SegmentedControl<ViewValue, ViewOption>, {
        'options': options,
        'modelValue': selected.value,
        'name': 'layout-mode',
        'onUpdate:modelValue': (value: ViewValue) => { selected.value = value },
      }),
    })))

    const radios = findAll(mounted.root, node => node.type === 'input' && node.props.type === 'radio')
    expect(radios.map(radio => radio.props.name)).toEqual(['layout-mode', 'layout-mode', 'layout-mode'])
    expect(radios[0]!.props.checked).toBe(true)
    expect(radios[1]!.props.disabled).toBe(true)

    ;(radios[1]!.props.onChange as () => void)()
    await nextTick()
    expect(selected.value).toBe('list')

    ;(radios[2]!.props.onChange as () => void)()
    await nextTick()
    expect(selected.value).toBe('compact')
    mounted.unmount()
  })

  it('narrows numeric and string Select options and supports slot children', async () => {
    const numericOptions: readonly SelectOption<1 | 2 | 3>[] = [
      { value: 1, label: '1x' },
      { value: 2, label: '2x' },
      { value: 3, label: '3x', disabled: true },
    ]
    const stringOptions: readonly SelectOption<'auto' | 'dark'>[] = [
      { value: 'auto', label: '跟随系统' },
      { value: 'dark', label: '深色' },
    ]

    const html = await renderToString(h(Select, {
      'id': 'speed-select',
      'size': 'sm',
      'variant': 'ghost',
      'options': numericOptions,
      'modelValue': 2,
      'aria-label': '播放倍速',
    }))

    expect(html).toContain('<select')
    expect(html).toContain('id="speed-select"')
    expect(html).toContain('select appearance-none select-sm select-ghost')
    expect(html).toContain('<option value="2" selected>2x</option>')
    expect(html).toContain('<option value="3" disabled>3x</option>')

    const renderer = createNodeRenderer()
    const receivedNumbers: (1 | 2 | 3)[] = []
    const numericMount = renderer.mount(h(Select<1 | 2 | 3>, {
      'options': numericOptions,
      'modelValue': 1,
      'onUpdate:modelValue': (value: 1 | 2 | 3) => { receivedNumbers.push(value) },
    }))
    const numericSelect = findAll(numericMount.root, node => node.type === 'select')[0]!
    ;(numericSelect.props.onChange as (event: { target: { value: string } }) => void)({ target: { value: '2' } })
    expect(receivedNumbers).toEqual([2])
    expect(typeof receivedNumbers[0]).toBe('number')
    numericMount.unmount()

    const receivedStrings: ('auto' | 'dark')[] = []
    const stringMount = renderer.mount(h(Select<'auto' | 'dark'>, {
      'options': stringOptions,
      'modelValue': 'auto',
      'onUpdate:modelValue': (value: 'auto' | 'dark') => { receivedStrings.push(value) },
    }))
    const stringSelect = findAll(stringMount.root, node => node.type === 'select')[0]!
    ;(stringSelect.props.onChange as (event: { target: { value: string } }) => void)({ target: { value: 'dark' } })
    expect(receivedStrings).toEqual(['dark'])
    stringMount.unmount()

    const slotHtml = await renderToString(h(Select, { 'aria-label': '语言', 'modelValue': 'zh' }, {
      default: () => [
        h('option', { value: 'zh' }, '中文'),
        h('option', { value: 'en' }, 'English'),
      ],
    }))
    expect(slotHtml).toContain('<option value="zh">中文</option>')
    expect(slotHtml).toContain('<option value="en">English</option>')

    const mixedOptions: readonly SelectOption<number | string>[] = [
      { value: 1, label: '数字一' },
      { value: '1', label: '字符串一' },
    ]
    const mixedStringSelectedHtml = await renderToString(h(Select<number | string>, {
      'aria-label': '混合选项',
      'options': mixedOptions,
      'modelValue': '1',
    }))
    expect(mixedStringSelectedHtml).toContain('<option value="n:1">数字一</option>')
    expect(mixedStringSelectedHtml).toContain('<option value="s:1" selected>字符串一</option>')

    const mixedNumberSelectedHtml = await renderToString(h(Select<number | string>, {
      'aria-label': '混合选项',
      'options': mixedOptions,
      'modelValue': 1,
    }))
    expect(mixedNumberSelectedHtml).toContain('<option value="n:1" selected>数字一</option>')
    expect(mixedNumberSelectedHtml).toContain('<option value="s:1">字符串一</option>')

    const receivedMixed: (number | string)[] = []
    const mixedMount = renderer.mount(h(Select<number | string>, {
      'options': mixedOptions,
      'modelValue': 1,
      'onUpdate:modelValue': (value: number | string) => { receivedMixed.push(value) },
    }))
    const mixedSelect = findAll(mixedMount.root, node => node.type === 'select')[0]!
    const mixedOptionNodes = findAll(mixedSelect, node => node.type === 'option')
    ;(mixedSelect.props.onChange as (event: { target: { value: string, selectedIndex: number } }) => void)({
      target: { value: String(mixedOptionNodes[1]!.props.value), selectedIndex: 1 },
    })
    ;(mixedSelect.props.onChange as (event: { target: { value: string, selectedIndex: number } }) => void)({
      target: { value: String(mixedOptionNodes[0]!.props.value), selectedIndex: 0 },
    })
    expect(receivedMixed).toEqual(['1', 1])
    expect(typeof receivedMixed[0]).toBe('string')
    expect(typeof receivedMixed[1]).toBe('number')
    mixedMount.unmount()
  })
})
