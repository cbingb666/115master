const assets = import.meta.glob<string>('./*.svg', { eager: true, query: '?raw', import: 'default' })

export const icons = Object.fromEntries(
  Object.entries(assets).map(([path, svg]) => [path, svg.trim().replace(/>\s+</g, '><')]),
)
