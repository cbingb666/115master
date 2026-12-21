import { identifyMedia } from '@115master/movie-code'

function encodeBase64(value: string): string {
  const bytes = new TextEncoder().encode(value)
  return btoa(Array.from(bytes, byte => String.fromCharCode(byte)).join(''))
}

/** 只将名称与当前提取结果编码到 GitHub issue 表单，不提交反馈。 */
export function createMovieCodeIssueUrl(filename: string): string {
  const url = new URL('https://github.com/cbingb666/115master/issues/new')
  url.searchParams.set('template', 'movie_code_error.yml')
  url.searchParams.set('filename-base64', encodeBase64(filename))
  url.searchParams.set('movie-code-base64', encodeBase64(identifyMedia({ filename }).code ?? '未识别'))
  return url.href
}
