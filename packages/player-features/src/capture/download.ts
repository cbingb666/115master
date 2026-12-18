export function downloadBlobUrl(url: string, filename: string): void {
  if (typeof document === 'undefined')
    return
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.rel = 'noopener'
  link.style.display = 'none'
  document.body.append(link)
  try {
    link.click()
  }
  finally {
    link.remove()
  }
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob)
  try {
    downloadBlobUrl(url, filename)
  }
  finally {
    // Give the browser a moment to hand the blob URL to the download manager before revoking.
    globalThis.setTimeout(() => URL.revokeObjectURL(url), 60_000)
  }
}

export async function copyPngBlobToClipboard(blob: Blob): Promise<boolean> {
  if (
    typeof navigator === 'undefined'
    || !navigator.clipboard?.write
    || typeof ClipboardItem === 'undefined'
  ) {
    return false
  }
  try {
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })])
    return true
  }
  catch {
    return false
  }
}
