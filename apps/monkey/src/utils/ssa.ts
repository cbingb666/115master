const ssaStyleFields = 'Name,Fontname,Fontsize,PrimaryColour,SecondaryColour,TertiaryColour,BackColour,Bold,Italic,BorderStyle,Outline,Shadow,Alignment,MarginL,MarginR,MarginV,AlphaLevel,Encoding'.toLowerCase().split(',')
const assStyleFields = 'Name,Fontname,Fontsize,PrimaryColour,SecondaryColour,OutlineColour,BackColour,Bold,Italic,Underline,StrikeOut,ScaleX,ScaleY,Spacing,Angle,BorderStyle,Outline,Shadow,Alignment,MarginL,MarginR,MarginV,Encoding'.split(',')
const alignment: Record<number, number> = { 1: 1, 2: 2, 3: 3, 4: 6, 5: 7, 6: 8, 7: 9, 8: 3, 9: 4, 10: 5, 11: 6 }

function colorWithAlpha(value: string | undefined, alpha: number, fallback: number) {
  const hex = value?.trim().match(/^&?H([\da-f]+)&?$/i)
  const number = value ? Number.parseInt(hex ? hex[1] : value, hex ? 16 : 10) : fallback
  const rgb = ((Number.isFinite(number) ? number : fallback) >>> 0) & 0xFFFFFF
  return `&H${alpha.toString(16).padStart(2, '0')}${rgb.toString(16).padStart(6, '0')}&`
}

/** 适配 SSA V4 样式；事件字段由共享 ASS 读取器处理。 */
export function normalizeSsaStyles(text: string): string {
  if (!/^\s*\[v4 styles\]\s*$/im.test(text) && !/^\s*ScriptType\s*:\s*v4\.00\s*$/im.test(text))
    return text

  let section = ''
  let styleFields = ssaStyleFields
  return text.replace(/[^\r\n]+/g, (line) => {
    const trimmed = line.trim()
    if (trimmed.startsWith('[')) {
      section = trimmed.toLowerCase()
      if (section === '[v4 styles]') {
        styleFields = ssaStyleFields
        return `[V4+ Styles]\nFormat: ${assStyleFields.join(', ')}`
      }
      return line
    }
    if (section === '[script info]' && /^ScriptType\s*:/i.test(trimmed))
      return 'ScriptType: v4.00+'
    if (section !== '[v4 styles]')
      return line

    const match = trimmed.match(/^(Format|Style)\s*:(.*)$/i)
    if (!match)
      return line
    const [, kind, content] = match
    const fields = content.trimStart().split(',')
    if (kind.toLowerCase() === 'format') {
      styleFields = fields.map(field => field.trim().toLowerCase())
      return ''
    }
    if (kind.toLowerCase() !== 'style')
      return line
    const style: Record<string, string> = Object.fromEntries(styleFields.map((field, index) => [field, fields[index]?.trim() ?? '']))
    const alpha = Math.max(0, Math.min(255, Number.parseInt(style.alphalevel, 10) || 0))
    // 与 libass 的 SSA 兼容语义一致：BackColour 同时决定描边和阴影，阴影透明度为 128。
    // https://github.com/libass/libass/blob/master/libass/ass.c
    Object.assign(style, {
      primarycolour: colorWithAlpha(style.primarycolour, alpha, 0xFFFFFF),
      secondarycolour: colorWithAlpha(style.secondarycolour, alpha, 0xFF),
      outlinecolour: colorWithAlpha(style.backcolour, alpha, 0),
      backcolour: colorWithAlpha(style.backcolour, 128, 0),
      alignment: String(alignment[Number(style.alignment)] ?? 2),
      underline: '0',
      strikeout: '0',
      scalex: '100',
      scaley: '100',
      spacing: '0',
      angle: '0',
    })
    return `Style: ${assStyleFields.map(field => style[field.toLowerCase()]).join(',')}`
  })
}
