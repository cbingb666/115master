export function group<T>(items: readonly T[], columns: number) {
  return Array.from(
    { length: Math.ceil(items.length / columns) },
    (_, index) => items.slice(index * columns, (index + 1) * columns),
  )
}
