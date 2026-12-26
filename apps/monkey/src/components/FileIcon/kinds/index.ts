export const icons = import.meta.glob<string>('./*.svg', { eager: true, query: '?inline', import: 'default' })
