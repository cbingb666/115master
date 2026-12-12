export interface ResizeResult {
  width: number
  height: number
}

/**
 * 计算图片在限定矩形内的等比缩放尺寸
 */
export function resize(
  originalWidth: number,
  originalHeight: number,
  maxWidth: number,
  maxHeight: number,
): ResizeResult {
  const scale = Math.min(1, maxWidth / originalWidth, maxHeight / originalHeight)
  return {
    width: Math.round(originalWidth * scale),
    height: Math.round(originalHeight * scale),
  }
}
