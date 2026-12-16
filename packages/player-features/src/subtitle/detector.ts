export async function loadSubtitleDetector() {
  return (await import('chardet')).analyse
}
