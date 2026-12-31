export const CDN_HOST = 'fastly.jsdelivr.net' as const
export const CDN_BASE_URL = `https://${CDN_HOST}` as const

export const EXTERNAL_CDN_ASSETS = {
  mediaPipeSkinModel: 'https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_multiclass_256x256/float32/1/selfie_multiclass_256x256.tflite',
  yuNetFaceModel: 'https://media.githubusercontent.com/media/opencv/opencv_zoo/f12e12798e8314f7c074a6656816c048dcc95b7a/models/face_detection_yunet/face_detection_yunet_2023mar.onnx',
} as const

const jsDelivrHostPattern = /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+jsdelivr\.net$/i

export function isCdnUrl(url: string): boolean {
  try {
    const parsed = new URL(url)
    return parsed.protocol === 'https:' && parsed.hostname === CDN_HOST && parsed.port === ''
  }
  catch {
    return false
  }
}

export function isJsDelivrHost(hostname: string): boolean {
  return jsDelivrHostPattern.test(hostname)
}
