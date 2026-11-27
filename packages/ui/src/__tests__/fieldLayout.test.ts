import type { FieldRowSlotProps } from '@115master/ui'
import { ActionRow, FieldGroup, FieldRow, SliderRow, Switch } from '@115master/ui'
import { describe, expect, it, vi } from 'vitest'
import { createCommentVNode, createRenderer, createTextVNode, defineComponent, Fragment, h, nextTick, ref } from 'vue'
import { renderToString } from 'vue/server-renderer'

interface MockNode {
  type: string
  props: Record<string, unknown>
  children: (MockNode | string)[]
  parent?: MockNode
  focus?: (options?: FocusOptions) => void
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

describe('field layout components (node runtime)', () => {
  it('imports FieldGroup, FieldRow, SliderRow, and ActionRow without browser globals', () => {
    expect(typeof globalThis.window).toBe('undefined')
    expect(typeof globalThis.document).toBe('undefined')
    expect(ActionRow).toBeDefined()
    expect(FieldGroup).toBeDefined()
    expect(FieldRow).toBeDefined()
    expect(SliderRow).toBeDefined()
  })

  it('enforces FieldGroup landmark naming priority and header reset behavior', async () => {
    const labelledHtml = await renderToString(h(FieldGroup, {
      title: '显示',
      label: '显示与浏览',
    }, {
      default: () => h('div', 'row'),
    }))
    expect(labelledHtml).toContain('aria-label="显示与浏览"')
    expect(labelledHtml).not.toContain('aria-labelledby=')
    expect(labelledHtml).toContain('>显示</h3>')

    const titledHtml = await renderToString(h(FieldGroup, {
      title: '画面调节',
    }, {
      default: () => h('div', 'row'),
    }))
    const labelledBy = titledHtml.match(/aria-labelledby="([^"]+)"/)?.[1]
    const headingId = titledHtml.match(/<h3 id="([^"]+)"/)?.[1]
    expect(labelledBy).toBeTruthy()
    expect(labelledBy).toBe(headingId)
    expect(titledHtml).not.toContain('aria-label=')

    const untitledHtml = await renderToString(h(FieldGroup, {
      label: '控制栏',
    }, {
      default: () => h('div', 'row'),
      footer: () => h('p', { class: 'footer-note' }, '已保存'),
    }))
    expect(untitledHtml).toContain('aria-label="控制栏"')
    expect(untitledHtml).not.toContain('<h3')
    expect(untitledHtml).toContain('class="footer-note"')

    const onReset = vi.fn()
    const renderer = createNodeRenderer()
    const mounted = renderer.mount(h(FieldGroup, {
      title: '字幕外观',
      resetLabel: '恢复默认',
      onReset,
    }, {
      default: () => h('div', 'row'),
    }))
    const button = findAll(mounted.root, node => node.type === 'button')[0]!
    expect(button.props['aria-label']).toBe('恢复默认')
    ;(button.props.onClick as (event: MouseEvent) => void)({} as MouseEvent)
    expect(onReset).toHaveBeenCalledTimes(1)
    mounted.unmount()
  })

  it('renders FieldGroup as="dl" with adjacent dt/dd siblings and srOnlyLabel', () => {
    const renderer = createNodeRenderer()
    const mounted = renderer.mount(h(FieldGroup, {
      title: '账号信息',
      as: 'dl',
    }, {
      default: () => [
        h(FieldRow, { label: '账号', srOnlyLabel: true }, {
          default: () => h('span', '示例用户'),
        }),
        h(FieldRow, { label: 'UID', indent: true }, {
          default: () => h('span', '1000248'),
        }),
      ],
    }))

    const dl = findAll(mounted.root, node => node.type === 'dl')[0]
    expect(dl).toBeDefined()

    const rows = findAll(dl!, node => node.type === 'div' && String(node.props.class ?? '').includes('ui-field-row--dl'))
    expect(rows).toHaveLength(2)
    expect(String(rows[0]!.props.class)).not.toContain('ui-field-row--indent')
    expect(String(rows[1]!.props.class)).toContain('ui-field-row--indent')

    for (const row of rows) {
      const elements = row.children.filter((child): child is MockNode => typeof child !== 'string')
      expect(elements.map(el => el.type)).toEqual(['dt', 'dd'])
    }

    const firstDt = findAll(rows[0]!, node => node.type === 'dt')[0]!
    expect(String(firstDt.props.class)).toContain('sr-only')
    mounted.unmount()
  })

  it('isolates labelAddon outside <label>, supports htmlFor=false, and binds description and error', () => {
    const onHelpClick = vi.fn()
    const onToggle = vi.fn()
    const renderer = createNodeRenderer()

    const mounted = renderer.mount(h(FieldGroup, { title: '控制' }, {
      default: () => [
        h(FieldRow, {
          'label': '自动播放',
          'role': 'group',
          'aria-label': '自动播放设置',
        }, {
          labelAddon: () => h('button', { type: 'button', onClick: onHelpClick }, '帮助'),
          default: ({ id }: FieldRowSlotProps) => h(Switch, { 'id': id, 'modelValue': false, 'onUpdate:modelValue': onToggle }),
        }),
        h(FieldRow, {
          label: '倒计时',
          description: '结束后自动切换下一集',
          error: '请输入 1–60 的整数秒',
          indent: true,
        }, {
          default: ({ id, describedBy, invalid }: FieldRowSlotProps) => h('input', {
            'id': id,
            'aria-describedby': describedBy,
            'aria-invalid': invalid ? 'true' : undefined,
          }),
        }),
        h(FieldRow, {
          label: '描边风格',
          htmlFor: false,
        }, {
          default: ({ id }: FieldRowSlotProps) => h('div', { 'data-control-id': id ?? 'none' }),
        }),
      ],
    }))

    const rows = findAll(mounted.root, node => node.type === 'div' && String(node.props.class ?? '').includes('ui-field-row') && !String(node.props.class ?? '').includes('__'))
    expect(rows).toHaveLength(3)

    expect(rows[0]!.props.role).toBe('group')
    expect(rows[0]!.props['aria-label']).toBe('自动播放设置')
    const labelNode = findAll(rows[0]!, node => node.type === 'label')[0]!
    const switchNode = findAll(rows[0]!, node => node.type === 'input')[0]!
    const helpButton = findAll(rows[0]!, node => node.type === 'button')[0]!
    expect(labelNode.props.for).toBe(switchNode.props.id)
    expect(findAll(labelNode, node => node.type === 'button')).toHaveLength(0)
    expect(helpButton.parent).toBe(labelNode.parent)
    ;(helpButton.props.onClick as () => void)()
    expect(onHelpClick).toHaveBeenCalledTimes(1)
    expect(onToggle).not.toHaveBeenCalled()

    const numberInput = findAll(rows[1]!, node => node.type === 'input')[0]!
    const desc = findAll(rows[1]!, node => node.type === 'p' && String(node.props.class ?? '').includes('ui-field-row__description'))[0]!
    const err = findAll(rows[1]!, node => node.type === 'p' && node.props.role === 'status')[0]!
    expect(numberInput.props['aria-invalid']).toBe('true')
    expect(numberInput.props['aria-describedby']).toBe(`${desc.props.id} ${err.props.id}`)
    expect(String(rows[0]!.props.class)).not.toContain('ui-field-row--indent')
    expect(String(rows[1]!.props.class)).toContain('ui-field-row--indent')
    expect(String(rows[2]!.props.class)).not.toContain('ui-field-row--indent')

    expect(findAll(rows[2]!, node => node.type === 'label')).toHaveLength(0)
    const spanLabel = findAll(rows[2]!, node => node.type === 'span' && String(node.props.class ?? '').includes('ui-field-row__label'))[0]!
    expect(spanLabel.children).toEqual(['描边风格'])
    const controlBox = findAll(rows[2]!, node => node.props['data-control-id'] === 'none')[0]
    expect(controlBox).toBeDefined()

    mounted.unmount()
  })

  it('handles SliderRow 3-column vs 4-column layout, dblclick reset, and focus return after reset', async () => {
    const renderer = createNodeRenderer()

    const threeCol = renderer.mount(h(SliderRow, {
      label: '字体大小',
      ariaLabel: '字幕字体大小',
      modelValue: 100,
      min: 80,
      max: 140,
      step: 10,
      formatValue: value => `${value}%`,
    }))
    const threeColRow = findAll(threeCol.root, node => node.type === 'div' && String(node.props.class ?? '').includes('ui-slider-row'))[0]!
    expect(String(threeColRow.props.class)).not.toContain('ui-slider-row--resettable')
    expect(findAll(threeCol.root, node => String(node.props.class ?? '').includes('ui-slider-row__reset'))).toHaveLength(0)
    const threeInput = findAll(threeCol.root, node => node.type === 'input')[0]!
    const threeLabel = findAll(threeCol.root, node => node.type === 'label')[0]!
    const threeOutput = findAll(threeCol.root, node => node.type === 'output')[0]!
    expect(threeLabel.props.for).toBe(threeInput.props.id)
    expect(threeOutput.props.for).toBe(threeInput.props.id)
    expect(threeInput.props['aria-label']).toBe('字幕字体大小')
    expect(threeOutput.children).toEqual(['100%'])
    threeCol.unmount()

    const value = ref(0)
    const mounted = renderer.mount(h(defineComponent({
      setup: () => () => h(SliderRow, {
        'label': '亮度',
        'modelValue': value.value,
        'min': -100,
        'max': 100,
        'defaultValue': 0,
        'onUpdate:modelValue': (next: number) => { value.value = next },
        'onReset': () => { value.value = 0 },
      }),
    })))

    const row = findAll(mounted.root, node => node.type === 'div' && String(node.props.class ?? '').includes('ui-slider-row'))[0]!
    expect(String(row.props.class)).toContain('ui-slider-row--resettable')
    expect(findAll(mounted.root, node => node.type === 'button')).toHaveLength(0)

    const input = findAll(mounted.root, node => node.type === 'input')[0]!
    const focusSpy = vi.fn()
    input.focus = focusSpy

    ;(input.props.onInput as (event: { target: { valueAsNumber: number } }) => void)({ target: { valueAsNumber: 40 } })
    await nextTick()
    expect(value.value).toBe(40)

    const output = findAll(mounted.root, node => node.type === 'output')[0]!
    expect(String(output.props.class)).toContain('font-medium')

    const resetButton = findAll(mounted.root, node => node.type === 'button')[0]!
    expect(resetButton.props['aria-label']).toBe('重置亮度')
    ;(resetButton.props.onClick as (event: MouseEvent) => void)({} as MouseEvent)
    await nextTick()

    expect(value.value).toBe(0)
    expect(focusSpy).toHaveBeenCalledWith({ preventScroll: true })
    expect(findAll(mounted.root, node => node.type === 'button')).toHaveLength(0)

    ;(input.props.onInput as (event: { target: { valueAsNumber: number } }) => void)({ target: { valueAsNumber: -20 } })
    await nextTick()
    expect(value.value).toBe(-20)
    ;(input.props.onDblclick as () => void)()
    await nextTick()
    expect(value.value).toBe(0)

    mounted.unmount()
  })

  it('renders ActionRow as a button with phrasing-only content, slots, description, and a decorative chevron', async () => {
    const html = await renderToString(h(ActionRow, { label: '账号', description: '登录与退出' }, {
      leading: () => h('i', { 'aria-hidden': 'true' }, 'icon'),
      trailing: () => h('span', '已登录'),
    }))
    expect(html).toMatch(/^<button type="button" class="ui-action-row"/)
    expect(html).not.toMatch(/<(?:div|p|section|article|aside|header|footer|main|nav|ul|ol|li|dl|dt|dd|h[1-6]|hr|blockquote|pre|table)[\s>]/i)

    const onClick = vi.fn()
    const renderer = createNodeRenderer()
    const mounted = renderer.mount(h(FieldGroup, null, {
      default: () => h(ActionRow, { label: '账号', description: '登录与退出', onClick }, {
        leading: () => h('i', { 'aria-hidden': 'true' }, 'icon'),
        trailing: () => h('span', { 'data-trailing': '' }, '已登录'),
      }),
    }))
    const button = findAll(mounted.root, node => node.type === 'button')[0]!
    expect(button.props.type).toBe('button')
    expect(button.props.disabled).toBe(false)
    const byClass = (name: string) => findAll(button, node => String(node.props.class ?? '').split(' ').includes(name))
    const leading = byClass('ui-action-row__leading')[0]!
    const trailing = byClass('ui-action-row__trailing')[0]!
    const chevron = byClass('ui-action-row__chevron')[0]!
    expect(byClass('ui-action-row__label')[0]!.children).toEqual(['账号'])
    expect(byClass('ui-action-row__description')[0]!.children).toEqual(['登录与退出'])
    expect(findAll(leading, node => node.type === 'i')).toHaveLength(1)
    expect(findAll(trailing, node => 'data-trailing' in node.props)).toHaveLength(1)
    expect(chevron.props['aria-hidden']).toBe('true')
    expect(findAll(chevron, node => node.type === 'svg')).toHaveLength(1)

    const event = { preventDefault: vi.fn() } as unknown as MouseEvent
    ;(button.props.onClick as (event: MouseEvent) => void)(event)
    expect(onClick).toHaveBeenCalledWith(event)
    mounted.unmount()
  })

  it.each([
    { name: 'undefined', slot: () => undefined },
    { name: 'null', slot: () => null },
    { name: 'boolean', slot: () => false },
    { name: 'empty string', slot: () => '' },
    { name: 'whitespace text', slot: () => createTextVNode('  ') },
    { name: 'comment', slot: () => createCommentVNode('empty') },
    { name: 'empty fragments and arrays', slot: () => h(Fragment, [[true, createCommentVNode()], h(Fragment, [])]) },
  ])('omits ActionRow slot wrappers for $name', async ({ slot }) => {
    const html = await renderToString(h(ActionRow, { label: '账号', href: '#account' }, {
      leading: slot,
      trailing: slot,
    }))
    expect(html).not.toContain('ui-action-row__leading')
    expect(html).not.toContain('ui-action-row__trailing')
  })

  it('renders ActionRow slot content inside non-empty fragments and arrays', async () => {
    const html = await renderToString(h(ActionRow, { label: '账号' }, {
      leading: () => h(Fragment, [h('i', { 'aria-hidden': 'true' })]),
      trailing: () => [false, [0]],
    }))
    expect(html).toContain('ui-action-row__leading')
    expect(html).toContain('<i aria-hidden="true"></i>')
    expect(html).toContain('ui-action-row__trailing')
    expect(html).toContain('>0<')
  })

  it('renders ActionRow as a link when href is set and forwards anchor attributes', () => {
    const onClick = vi.fn()
    const renderer = createNodeRenderer()
    const mounted = renderer.mount(h(ActionRow, {
      label: 'GitHub 主页',
      href: 'https://example.com',
      target: '_blank',
      rel: 'noopener noreferrer',
      title: 'GitHub 主页',
      class: 'extra',
      onClick,
    }))
    expect(findAll(mounted.root, node => node.type === 'button')).toHaveLength(0)
    const link = findAll(mounted.root, node => node.type === 'a')[0]!
    expect(link.props).toMatchObject({
      href: 'https://example.com',
      target: '_blank',
      rel: 'noopener noreferrer',
      title: 'GitHub 主页',
    })
    expect(link.props['aria-disabled']).toBeUndefined()
    expect(String(link.props.class)).toBe('ui-action-row extra')
    const event = { preventDefault: vi.fn() } as unknown as MouseEvent
    ;(link.props.onClick as (event: MouseEvent) => void)(event)
    expect(onClick).toHaveBeenCalledWith(event)
    expect(event.preventDefault).not.toHaveBeenCalled()
    mounted.unmount()
  })

  it('disables ActionRow buttons natively and links via aria-disabled without forwarding clicks', () => {
    const onButtonClick = vi.fn()
    const onLinkClick = vi.fn()
    const renderer = createNodeRenderer()
    const mounted = renderer.mount(h('div', [
      h(ActionRow, { label: '赞助', disabled: true, onClick: onButtonClick }),
      h(ActionRow, { label: '反馈', href: 'https://example.com', target: '_blank', disabled: true, onClick: onLinkClick }),
    ]))

    const button = findAll(mounted.root, node => node.type === 'button')[0]!
    expect(button.props.disabled).toBe(true)
    ;(button.props.onClick as (event: MouseEvent) => void)({ preventDefault: vi.fn() } as unknown as MouseEvent)
    expect(onButtonClick).not.toHaveBeenCalled()

    const link = findAll(mounted.root, node => node.type === 'a')[0]!
    expect(link.props.href).toBeUndefined()
    expect(link.props['aria-disabled']).toBe('true')
    expect(link.props.tabindex).toBe(-1)
    const event = { preventDefault: vi.fn() } as unknown as MouseEvent
    ;(link.props.onClick as (event: MouseEvent) => void)(event)
    expect(event.preventDefault).toHaveBeenCalled()
    expect(onLinkClick).not.toHaveBeenCalled()
    mounted.unmount()
  })

  it('hides the ActionRow chevron with chevron=false and replaces it via the chevronIcon slot', () => {
    const renderer = createNodeRenderer()
    const plain = renderer.mount(h(ActionRow, { label: '无箭头', chevron: false }))
    expect(findAll(plain.root, node => String(node.props.class ?? '').includes('ui-action-row__chevron'))).toHaveLength(0)
    expect(findAll(plain.root, node => node.type === 'svg')).toHaveLength(0)
    plain.unmount()

    const custom = renderer.mount(h(ActionRow, { label: '自定义箭头' }, {
      chevronIcon: () => h('i', { 'data-custom-chevron': '' }),
    }))
    const chevron = findAll(custom.root, node => String(node.props.class ?? '').includes('ui-action-row__chevron'))[0]!
    expect(findAll(chevron, node => 'data-custom-chevron' in node.props)).toHaveLength(1)
    expect(findAll(chevron, node => node.type === 'svg')).toHaveLength(0)
    custom.unmount()
  })
})
