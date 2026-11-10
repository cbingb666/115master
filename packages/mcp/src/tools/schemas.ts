import { z } from 'zod'

export const empty = z.strictObject({})
export const id = z.string().regex(/^\d+$/).describe('Decimal identifier as a string')
export const ids = z.array(id).nonempty()
export const pickcode = z.string().regex(/^[a-z0-9]+$/i).describe('File pickcode')
export const nonemptyText = z.string().min(1)
export const bit = z.literal([0, 1])
export const nonnegativeInteger = z.int().min(0)
export const positiveInteger = z.int().min(1)
export const pageLimit = positiveInteger.max(1150)
export const defaultPageLimit = 115
export const searchWindow = 10_000
export const json = z.literal('json')

export const pagination = {
  offset: nonnegativeInteger.default(0).describe('Zero-based item offset'),
  limit: pageLimit.default(defaultPageLimit).describe('Maximum number of items to return'),
}

export const searchWindowCheck = {
  message: 'Search only supports the first 10,000 results. Narrow your search by directory, date, label, or query.',
  path: ['offset'],
}

export function withinSearchWindow({ offset, limit }: { offset: number, limit: number }) {
  return offset + limit <= searchWindow
}

export const sorting = {
  o: z.enum(['file_name', 'user_utime', 'user_ptime', 'user_otime', 'file_size']).optional(),
  asc: bit.optional().describe('Use 1 for ascending order'),
  fc_mix: bit.optional().describe('Use 0 to keep folders first'),
}

export function indexed(key: string, values: readonly string[]) {
  return Object.fromEntries(values.map((value, index) => [`${key}[${index}]`, value]))
}
