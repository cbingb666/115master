export function isImageExtension(extension: string): boolean {
  return ['jpg', 'jpeg', 'png', 'gif', 'bmp', 'webp', 'ico', 'svg', 'tif', 'tiff', 'heic', 'heif', 'heif-srgb', 'heif-srgb-alpha', 'heif-srgb-alpha-heic', 'heif-srgb-alpha-heif'].includes(extension)
}
