let activeDialogClose: (() => void) | undefined

export function registerActiveMagnetDialog(close: () => void): () => void {
  activeDialogClose = close
  return () => {
    if (activeDialogClose === close)
      activeDialogClose = undefined
  }
}

export function hasActiveMagnetDialog(): boolean {
  return activeDialogClose !== undefined
}

export function closeActiveMagnetDialog(): void {
  try {
    activeDialogClose?.()
  }
  catch {}
  activeDialogClose = undefined
}
