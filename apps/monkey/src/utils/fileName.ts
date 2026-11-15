const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' })

export function splitFileName(name: string, { directory = false } = {}) {
  const basenameStart = Math.max(name.lastIndexOf('/'), name.lastIndexOf('\\')) + 1
  const dot = name.lastIndexOf('.')
  const stemEnd = !directory && dot > basenameStart && dot < name.length - 1 ? dot : name.length
  const ending = Array.from(segmenter.segment(name.slice(basenameStart, stemEnd)), part => part.segment).slice(-3).join('')
  const splitIndex = stemEnd - ending.length
  return { start: name.slice(0, splitIndex), end: name.slice(splitIndex) }
}
