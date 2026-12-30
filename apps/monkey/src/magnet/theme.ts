export type MagnetTheme = 'light' | 'dark'

function scheme(value: string | undefined) {
  const single = value?.replace(/\bonly\b/g, '').trim()
  return single === 'light' || single === 'dark' ? single : undefined
}

export function magnetTheme(link: Node): MagnetTheme {
  let declared: MagnetTheme | undefined
  const rgb = [0, 0, 0]
  let remaining = 1
  for (let node = link.parentElement; node; node = node.parentElement) {
    const style = getComputedStyle(node)
    declared ??= scheme(style.colorScheme)
    if (style.backgroundImage && style.backgroundImage !== 'none')
      break
    const color = style.backgroundColor
    if (!color || color === 'transparent')
      continue
    const parts = /^rgba?\((.+)\)$/.exec(color)?.[1]?.split(',').map(Number)
    if (!parts || parts.length < 3 || !parts.every(Number.isFinite))
      break
    const alpha = parts[3] ?? 1
    for (let i = 0; i < 3; i++)
      rgb[i] = rgb[i]! + parts[i]! / 255 * remaining * alpha
    remaining *= 1 - alpha
    if (remaining < 0.005) {
      const linear = rgb.map(v => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
      return 0.2126 * linear[0]! + 0.7152 * linear[1]! + 0.0722 * linear[2]! < 0.18 ? 'dark' : 'light'
    }
  }
  return declared ?? scheme(getComputedStyle(document.documentElement).colorScheme)
    ?? scheme(document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]')?.content)
    ?? (window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')
}
