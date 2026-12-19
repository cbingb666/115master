export function group<T>(items: readonly T[], columns: number) {
  return Array.from(
    { length: Math.ceil(items.length / columns) },
    (_, index) => items.slice(index * columns, (index + 1) * columns),
  )
}

/** 标题独占一行。条目的扁平索引不受标题和每组末行空列影响。 */
export function groupSections<T>(items: readonly T[], columns: number, sizes: readonly number[]) {
  const rows: T[][] = []
  const headings = new Map<number, number>()
  const starts: number[] = []
  const rowByItem = new Uint32Array(items.length)
  let index = 0
  sizes.forEach((size, section) => {
    headings.set(rows.length, section)
    rows.push([])
    for (let offset = 0; offset < size; offset += columns) {
      const end = index + Math.min(columns, size - offset)
      starts[rows.length] = index
      rowByItem.fill(rows.length, index, end)
      rows.push(items.slice(index, end))
      index = end
    }
  })
  return { rows, headings, starts, rowByItem }
}

export function galleryRowHeight(width: number) {
  return width >= 600 ? 206 : width >= 360 ? 218 : 228
}
