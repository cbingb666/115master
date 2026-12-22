const FRAGMENT_REM_RE = /"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\/\*[\s\S]*?\*\/|url\(\s*[^)"'\s][^)]*\)|(?<![\w.-])(-?(?:\d+\.\d+|\d+|\.\d+))rem(?![\w-])/gi

const DECLARATION_AT_RULES = new Set([
  '@property',
  '@font-face',
  '@page',
  '@counter-style',
  '@font-palette-values',
  '@position-try',
])

function formatPx(remValue: string, rootPx: number): string {
  const px = Number(remValue) * rootPx
  const normalized = Object.is(px, -0) ? 0 : px
  const formatted = Number.isInteger(normalized)
    ? String(normalized)
    : String(Number(normalized.toFixed(4)))
  return `${formatted}px`
}

function replaceRemInFragment(fragment: string, rootPx: number): string {
  return fragment.replace(FRAGMENT_REM_RE, (match, num?: string) => (
    num === undefined ? match : formatPx(num, rootPx)
  ))
}

function readAtRuleName(css: string, index: number): string {
  let end = index + 1
  while (end < css.length && /[\w-]/.test(css[end]!))
    end++
  return css.slice(index, end).toLowerCase()
}

function isConditionalAtRule(name: string): boolean {
  return name === '@media' || name === '@container' || name === '@supports'
}

const AT_PROPERTY_RE = /@property\s+(--[\w-]+)\s*\{([^}]*)\}/gi

function extractPropertyField(body: string, key: string): string | undefined {
  const re = new RegExp(`(?:^|;)\\s*${key}\\s*:\\s*([^;]+)`, 'i')
  const match = re.exec(body)
  return match?.[1]?.trim()
}

/**
 * Shadow DOM 内的 `@property` 规则在 Chromium 等浏览器中不会注册到全局作用域，
 * 而 Tailwind v4 自带的 `@supports` 降级条件在支持 `@property` 的浏览器上为假，
 * 导致 `--tw-border-style: solid`、`--tw-translate-y: 0` 等 60+ 初始值全部未定义。
 * 在样式表最前部合成位于最低层叠层的 `@layer properties` 初始值规则，与 Tailwind v4 语义保持一致。
 */
function synthesizeShadowProperties(css: string): string {
  if (!css.includes('@property'))
    return css

  const inheritedDecls: string[] = []
  const localDecls: string[] = []
  const seen = new Set<string>()
  const stripped = css.replace(/\/\*[\s\S]*?\*\//g, '')

  for (const match of stripped.matchAll(AT_PROPERTY_RE)) {
    const name = match[1]
    const body = match[2] ?? ''
    if (!name || seen.has(name))
      continue
    seen.add(name)

    const inherits = extractPropertyField(body, 'inherits')?.toLowerCase() === 'true'
    const initialValue = extractPropertyField(body, 'initial-value')
    if (inherits) {
      if (initialValue !== undefined)
        inheritedDecls.push(`${name}:${initialValue}`)
    }
    else {
      localDecls.push(`${name}:${initialValue !== undefined ? initialValue : 'initial'}`)
    }
  }

  if (!inheritedDecls.length && !localDecls.length)
    return css

  const rules: string[] = []
  if (inheritedDecls.length)
    rules.push(`:host{${inheritedDecls.join(';')};}`)
  if (localDecls.length)
    rules.push(`*,::before,::after,::backdrop{${localDecls.join(';')};}`)
  return `@layer properties{${rules.join('')}}\n${css}`
}

/**
 * 将 Shadow DOM 内联样式表中的 `rem` 长度单位按固定基准（默认 1rem = 16px）归一化为 `px`，
 * 并合成 Shadow DOM 生效的 `@layer properties` 初始值，
 * 避免第三方站点设置 `html { font-size: 10px }`（Bootstrap 3）或 `100px` 时缩放 Shadow DOM UI，
 * 以及避免 Chromium 忽略 ShadowRoot 内 `@property` 导致的 Tailwind v4 边线/位移失效。
 *
 * 仅转换 CSS 声明值与 `@media` / `@container` / `@supports` 条件中的 `rem`，
 * 完整保留选择器（含 Tailwind 转义类名如 `.rounded-\[1\.375rem\]`、`.\@container`）、
 * 字符串字面量、注释与无引号 `url(...)`。
 */
export function normalizeShadowCss(cssText: string, rootPx = 16): string {
  if (!cssText || (!cssText.includes('rem') && !cssText.includes('@property')))
    return cssText

  if (!cssText.includes('rem'))
    return synthesizeShadowProperties(cssText)

  const out: string[] = []
  let i = 0
  const len = cssText.length
  /**
   * 追踪嵌套花括号栈：
   * - 'at': 顶层分组/层块（@media / @layer / @supports / @container），内部先出现选择器
   * - 'rule': 规则声明块（或声明型 @ 规则、或规则内嵌套的 @media/@starting-style），内部包含 `prop: value;`
   */
  const blockStack: Array<'at' | 'rule'> = []
  let inAtRulePrelude = false
  let convertAtRulePrelude = false
  let declarationAtRule = false
  let pendingStart = 0

  const flushRaw = (end: number) => {
    if (end > pendingStart) {
      out.push(cssText.slice(pendingStart, end))
      pendingStart = end
    }
  }

  while (i < len) {
    const ch = cssText[i]!

    // 0. 跳过 CSS 反斜杠转义（防止 Tailwind 转义选择器如 .\@container / .\@[40rem]\:p-4 / \' 误入状态机）
    if (ch === '\\') {
      i = Math.min(i + 2, len)
      continue
    }

    // 1. 跳过注释 /* ... */
    if (ch === '/' && cssText[i + 1] === '*') {
      const end = cssText.indexOf('*/', i + 2)
      i = end === -1 ? len : end + 2
      continue
    }

    // 2. 跳过字符串字面量 "..." / '...'
    if (ch === '"' || ch === '\'') {
      const quote = ch
      i++
      while (i < len) {
        if (cssText[i] === '\\') {
          i += 2
          continue
        }
        if (cssText[i] === quote) {
          i++
          break
        }
        i++
      }
      continue
    }

    // 3. 识别 @ 规则头部
    if (ch === '@') {
      flushRaw(i)
      const atName = readAtRuleName(cssText, i)
      inAtRulePrelude = true
      convertAtRulePrelude = isConditionalAtRule(atName)
      declarationAtRule = DECLARATION_AT_RULES.has(atName)
      i++
      continue
    }

    if (ch === '{') {
      if (inAtRulePrelude) {
        if (convertAtRulePrelude) {
          out.push(replaceRemInFragment(cssText.slice(pendingStart, i), rootPx))
          pendingStart = i
        }
        const parentIsRule = blockStack[blockStack.length - 1] === 'rule'
        blockStack.push(declarationAtRule || parentIsRule ? 'rule' : 'at')
        inAtRulePrelude = false
        convertAtRulePrelude = false
        declarationAtRule = false
      }
      else {
        flushRaw(i)
        blockStack.push('rule')
      }
      i++
      continue
    }

    if (ch === '}') {
      flushRaw(i)
      blockStack.pop()
      inAtRulePrelude = false
      convertAtRulePrelude = false
      declarationAtRule = false
      i++
      continue
    }

    if (ch === ';' && inAtRulePrelude) {
      flushRaw(i + 1)
      inAtRulePrelude = false
      convertAtRulePrelude = false
      declarationAtRule = false
      i++
      continue
    }

    // 4. 在规则块内部遇到 `:` 时，扫描到 `;` / `}` / `{` 以区分“声明值”与“嵌套伪类选择器”
    if (ch === ':' && !inAtRulePrelude && blockStack[blockStack.length - 1] === 'rule') {
      const valueStart = i + 1
      let j = valueStart
      let parenDepth = 0
      let isNestedSelector = false

      while (j < len) {
        const c = cssText[j]!
        if (c === '\\') {
          j += 2
          continue
        }
        if (c === '/' && cssText[j + 1] === '*') {
          const end = cssText.indexOf('*/', j + 2)
          j = end === -1 ? len : end + 2
          continue
        }
        if (c === '"' || c === '\'') {
          const quote = c
          j++
          while (j < len) {
            if (cssText[j] === '\\') {
              j += 2
              continue
            }
            if (cssText[j] === quote) {
              j++
              break
            }
            j++
          }
          continue
        }
        if (c === '(') {
          parenDepth++
          j++
          continue
        }
        if (c === ')') {
          if (parenDepth > 0)
            parenDepth--
          j++
          continue
        }
        if (parenDepth === 0) {
          if (c === '{') {
            // 嵌套规则选择器（如 &:hover { ... }），不转换选择器部分
            isNestedSelector = true
            break
          }
          if (c === ';' || c === '}') {
            break
          }
        }
        j++
      }

      if (!isNestedSelector) {
        flushRaw(valueStart)
        out.push(replaceRemInFragment(cssText.slice(valueStart, j), rootPx))
        pendingStart = j
        i = j
        continue
      }
    }

    i++
  }

  flushRaw(len)
  return synthesizeShadowProperties(out.join(''))
}
