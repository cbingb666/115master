import { projectionCodes, stripLeadingMetadata } from './mediaMetadata.ts'

const namedWesternSourcePattern = /^x[-._]?art(?=[._\s-])/i
const datedSceneReleasePattern = /^(?!\d{0,4}[a-z]{2,5}\d{3})(?:[a-z][a-z\d]{1,24}|[a-z\d]{2,10}(?:\.[a-z]{2,16})+)(?:[._-]| - )(?:(?:\d{2}|\d{4})[._\s-](?:0[1-9]|1[0-2])[._\s-](?:0[1-9]|[12]\d|3[01])|(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01]))(?=$|[._\s-])/i
const cjkPattern = /[\u3040-\u30FF\u3400-\u9FFF\uAC00-\uD7AF]/
const englishWordPattern = /(?<![a-z\d])[a-z]{2,}(?![a-z\d])/gi
const sceneClipPrefix = 'sz'

export function isNamedWesternSceneRelease(filename: string): boolean {
  return namedWesternSourcePattern.test(stripLeadingMetadata(filename))
}

export function isDatedSceneRelease(filename: string): boolean {
  return datedSceneReleasePattern.test(stripLeadingMetadata(filename))
}

export function isEnglishSceneTitle(filename: string): boolean {
  if (cjkPattern.test(filename))
    return false
  return (filename.match(englishWordPattern)?.length ?? 0) >= 3
}

export function isWesternSceneMarker(prefix: string, number: string, compact: boolean): boolean {
  const normalizedPrefix = prefix.toLowerCase()
  return normalizedPrefix === sceneClipPrefix
    || (compact && projectionCodes.has(`${normalizedPrefix}${number}`))
}
