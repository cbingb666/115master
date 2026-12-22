const FRAGMENT_REM_RE = /"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\/\*[\s\S]*?\*\/|(?<![\w.-])(-?(?:\d+\.\d+|\d+|\.\d+))rem(?![\w-])/g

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

function isAtRuleHeaderStart(css: string, index: number): boolean {
  const rest = css.slice(index).toLowerCase()
  return rest.startsWith('@media') || rest.startsWith('@container') || rest.startsWith('@supports')
}

/**
 * 将 Shadow DOM 内联样式表中的 `rem` 长度单位按固定基准（默认 1rem = 16px）归一化为 `px`，
 * 避免第三方站点设置 `html { font-size: 10px }`（Bootstrap 3）或 `100px` 时缩放 Shadow DOM UI。
 *
 * 仅转换 CSS 声明值与 `@media` / `@container` / `@supports` 条件中的 `rem`，
 * 完整保留选择器（含 Tailwind 任意值转义类名如 `.rounded-\[1\.375rem\]`）、字符串字面量与注释。
 */
export function normalizeShadowCss(cssText: string, rootPx = 16): string {
  if (!cssText || !cssText.includes('rem'))
    return cssText

  const out: string[] = []
  let i = 0
  const len = cssText.length
  /**
   * 追踪嵌套花括号栈：
   * - 'at': 条件/层块（@media / @layer / @supports / @container），内部仍会出现选择器，不直接把冒号当声明值
   * - 'rule': 规则声明块，内部包含 `prop: value;`（也可能包含 CSS 嵌套规则，通过区分 `:` 与 `{` 处理）
   */
  const blockStack: Array<'at' | 'rule'> = []
  let inAtRulePrelude = false
  let convertAtRulePrelude = false
  let pendingStart = 0

  const flushRaw = (end: number) => {
    if (end > pendingStart) {
      out.push(cssText.slice(pendingStart, end))
      pendingStart = end
    }
  }

  while (i < len) {
    const ch = cssText[i]!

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

    // 3. 识别 @media / @container / @supports / 其他 @ 规则头部
    if (ch === '@') {
      flushRaw(i)
      inAtRulePrelude = true
      convertAtRulePrelude = isAtRuleHeaderStart(cssText, i)
      i++
      continue
    }

    if (ch === '{') {
      if (inAtRulePrelude) {
        if (convertAtRulePrelude) {
          out.push(replaceRemInFragment(cssText.slice(pendingStart, i), rootPx))
          pendingStart = i
        }
        inAtRulePrelude = false
        convertAtRulePrelude = false
        blockStack.push('at')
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
      i++
      continue
    }

    if (ch === ';' && inAtRulePrelude) {
      flushRaw(i + 1)
      inAtRulePrelude = false
      convertAtRulePrelude = false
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
  return out.join('')
}
