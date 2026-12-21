/** 严格模式识别命中多候选番号、剧集特征或无法确认唯一有效编码时抛出的错误。 */
export class MovieCodeAmbiguousError extends Error {
  readonly candidates: readonly string[]

  constructor(message = '无法确认唯一匹配的影片编号', candidates: readonly string[] = []) {
    super(message)
    this.name = 'MovieCodeAmbiguousError'
    this.candidates = [...candidates]
  }
}
