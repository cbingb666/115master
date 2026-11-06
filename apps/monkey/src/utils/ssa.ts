const ssaStyleFields = 'Name,Fontname,Fontsize,PrimaryColour,SecondaryColour,TertiaryColour,BackColour,Bold,Italic,BorderStyle,Outline,Shadow,Alignment,MarginL,MarginR,MarginV,AlphaLevel,Encoding'.toLowerCase().split(',')
const assStyleFields = 'Name,Fontname,Fontsize,PrimaryColour,SecondaryColour,OutlineColour,BackColour,Bold,Italic,Underline,StrikeOut,ScaleX,ScaleY,Spacing,Angle,BorderStyle,Outline,Shadow,Alignment,MarginL,MarginR,MarginV,Encoding'.split(',')
const alignment: Record<number, number> = { 1: 1, 2: 2, 3: 3, 4: 6, 5: 7, 6: 8, 7: 9, 8: 3, 9: 4, 10: 5, 11: 6 }

function colorWithAlpha(value: string | undefined, alpha: number, fallback: number) {
  const hex = value?.trim().match(/^&?H([\da-f]+)&?$/i)
  const number = value ? Number.parseInt(hex ? hex[1] : value, hex ? 16 : 10) : fallback
  const rgb = ((Number.isFinite(number) ? number : fallback) >>> 0) & 0xFFFFFF
  return `&H${alpha.toString(16).padStart(2, '0')}${rgb.toString(16).padStart(6, '0')}&`
}

/** 将 SSA V4 的旧字段适配给 ASS 渲染器；用于校验和渲染，保留原文供预览和下载。 */
export function normalizeSsa(text: string): string {
  if (!/^\s*\[v4 styles\]\s*$/im.test(text) && !/^\s*ScriptType\s*:\s*v4\.00\s*$/im.test(text))
    return text

  let section = ''
  let styleFields = ssaStyleFields
  let markedIndex = -1
  const lines = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n')
  return lines.map((line) => {
    const trimmed = line.trim()
    if (trimmed.startsWith('[')) {
      section = trimmed.toLowerCase()
      if (section === '[v4 styles]') {
        styleFields = ssaStyleFields
        return `[V4+ Styles]\nFormat: ${assStyleFields.join(', ')}`
      }
      if (section === '[events]') {
        markedIndex = 0
        return '[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text'
      }
      return line
    }
    if (section === '[script info]' && /^ScriptType\s*:/i.test(trimmed))
      return 'ScriptType: v4.00+'

    const match = trimmed.match(/^(Format|Style|Dialogue|Comment)\s*:(.*)$/i)
    if (!match)
      return line
    const [, kind, content] = match
    const fields = content.trimStart().split(',')
    if (section === '[v4 styles]') {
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
    }
    if (section === '[events]') {
      if (kind.toLowerCase() === 'format') {
        markedIndex = fields.findIndex(field => field.trim().toLowerCase() === 'marked')
        if (markedIndex >= 0)
          fields[markedIndex] = 'Layer'
      }
      else if (markedIndex >= 0 && /^(?:dialogue|comment)$/i.test(kind)) {
        fields[markedIndex] = '0'
      }
      return `${kind}: ${fields.join(',')}`
    }
    return line
  }).join('\n')
}
