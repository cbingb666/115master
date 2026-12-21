import { formatMovieFailureReason } from '@115master/movie-source/service'

/** 只返回固定文案和可确认的状态码。脚本管理器的异常可能含完整请求地址。 */
export const failureReason = formatMovieFailureReason
