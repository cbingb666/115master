export function is115Origin(loc: Pick<Location, 'protocol' | 'hostname'> = location): boolean {
  return loc.protocol === 'https:' && (loc.hostname === '115.com' || loc.hostname === 'dl.115cdn.net')
}
